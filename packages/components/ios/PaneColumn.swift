import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// Where a column's toolbar item sits.
enum PaneToolbarPlacement: String, Enumerable {
  case compactPrincipal
  case largeSubtitle
  case primaryAction
  case principal
  case range
  case topBarLeading
  case topBarTrailing

  var placement: ToolbarItemPlacement {
    switch self {
    case .largeSubtitle: .largeSubtitle
    case .primaryAction: .primaryAction
    case .compactPrincipal, .principal: .principal
    case .topBarLeading: .topBarLeading
    case .range, .topBarTrailing: .topBarTrailing
    }
  }
}

final class PaneToolbarItemProps: UIBaseViewProps {
  @Field var placement: PaneToolbarPlacement = .topBarTrailing
  // The item keeps its place when the bar runs out of room, such as the account or a primary action.
  @Field var prominent = false
}

// One item of a column's toolbar, drawn by the column that holds it.
struct PaneToolbarItemView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneToolbarItemProps

  init(props: PaneToolbarItemProps) {
    self.props = props
  }

  var body: some View {
    Children()
  }
}

final class PaneColumnProps: UIBaseViewProps {
  @Field var large = false
  // Something opened in the column's place leads with its own Back, so the system's would leave the column instead.
  @Field var hidesBack = false
  @Field var title = ""
  @Field var notice = ""
}

// One column of the split: its content under its title and toolbar. The structure is the same whatever the column's title and items, so a fold, a rotation or an action arriving never rebuilds the list under it, which would send it back to the top.
struct PaneColumnView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneColumnProps
  @State private var showingNotice = false
  @StateObject private var hold = TitleHold()
  @Environment(\.readingPosition) private var position
  @Environment(\.paneBeside) private var beside
  @Environment(\.paneStacked) private var stacked

  init(props: PaneColumnProps) {
    self.props = props
  }

  // ExpoUI registers each view inside the base view that applies its modifiers.
  private typealias ItemView = UIBaseView<PaneToolbarItemProps, PaneToolbarItemView>

  private struct Item: Identifiable {
    let id: ExpoSwiftUI.ChildIdentity
    let view: ItemView
  }

  var body: some View {
#if compiler(>=6.4) // Xcode 27
    if #available(iOS 27.0, *) {
      titled.toolbar {
        ForEach(items.filter { $0.view.props.placement != .range }) { item in
          ToolbarItem(placement: item.view.props.placement.placement) { item.view }
            .visibilityPriority(item.view.props.prominent ? .high : .automatic)
        }
      }
    } else {
      titled.toolbar {
        ForEach(items.filter { $0.view.props.placement != .range }) { item in
          ToolbarItem(placement: item.view.props.placement.placement) { item.view }
        }
      }
    }
#else
    titled.toolbar {
      ForEach(items.filter { $0.view.props.placement != .range }) { item in
        ToolbarItem(placement: item.view.props.placement.placement) { item.view }
      }
    }
#endif
  }

  private var titled: some View {
    // A switch between the column's views, such as an app's Runs · Logs · Metrics, or its range stands on the canvas under the title, above the rows rather than over them: the list starts under it, so no row, such as a chart's Peak p95, ever shows through or around the picker, and the list's real top is the picker's foot.
    VStack(spacing: 0) {
      ForEach(ranges) { item in
        item.view
          .padding(.horizontal, 16)
          .padding(.vertical, 6)
      }
      ForEach(content, id: \.childIdentity) { child in
        let view: any View = child.childView
        AnyView(view)
      }
    }
    .toolbar {
      // A large title never collapses into a centred one: scrolled, or held collapsed across a fold, the bar keeps only its actions.
      if props.large && !hold.bare {
        ToolbarItem(placement: .principal) {
          Color.clear.frame(width: 1, height: 1).accessibilityHidden(true)
        }
        .sharedBackgroundVisibility(.hidden)
      }
      if !props.notice.isEmpty {
        ToolbarItem(placement: .topBarTrailing) {
          Button {
            showingNotice.toggle()
          } label: {
            Circle().fill(.red).frame(width: 9, height: 9)
              .frame(width: 44, height: 44).contentShape(Rectangle())
          }
          .accessibilityLabel(Text(props.notice))
          .popover(isPresented: $showingNotice) {
            Text(props.notice)
              .font(.subheadline)
              .padding()
              .presentationCompactAdaptation(.popover)
          }
        }
        .sharedBackgroundVisibility(.hidden)
      }
    }
    .navigationTitle(props.title)
    .navigationBarBackButtonHidden(props.hidesBack)
    // A list's title is large folded and open, as is a detail's that names it.
    // The props arrive after a fold, so a large title held over from the cover
    // would lay the list out under it and cost the open list its top margin.
    .navigationBarTitleDisplayMode(displayedLarge ? .large : .inline)
    .background(ListFinder(hold: hold))
  }

  private var displayedLarge: Bool {
    hold.large(props.large, position: position, stacked: stacked)
  }

  private var ranges: [Item] {
    items.filter { $0.view.props.placement == .range }
  }

  private var content: [any ExpoSwiftUI.AnyChild] {
    (props.children ?? []).filter { !($0.childView is ItemView) }
  }

  private var items: [Item] {
    (props.children ?? []).compactMap { child in
      guard let view = child.childView as? ItemView else { return nil }
      // The title menu replaces the sidebar on the cover display. Use the same
      // size class as the split, including the first frame after a fold.
      if beside && view.props.placement == .compactPrincipal { return nil }
      return Item(id: child.childIdentity, view: view)
    }
  }
}

// A fold can mount a new list whose place is restored after its title is
// laid out, and the system would then draw a large title over the restored
// rows. A list that turns large holds its title collapsed until the list
// has attached, any restore has landed, and the reader is at the top.
@MainActor
private final class TitleHold: ObservableObject {
  weak var list: UIScrollView? {
    didSet {
      if list !== oldValue {
        width = list?.bounds.width ?? 0
        observe()
        watchTop()
        watchPage()
        pin()
        holdPage()
      }
    }
  }
  private var width: CGFloat = 0
  private var topObservation: NSKeyValueObservation?
  // A page held at its top under its whole title until the reader takes it, recovering the title a few times at most.
  private var pageHeld = false
  private var pageSized = false
  private var pageRecoveries = 0
  private var pagePull = PagePull.none
  private var settleQueued = false
  private var pageObservation: NSKeyValueObservation?
  private var marks: NSObjectProtocol?

  private enum PagePull {
    case none, pending, done
  }

  deinit {
    if let marks { NotificationCenter.default.removeObserver(marks) }
    if let bars { NotificationCenter.default.removeObserver(bars) }
  }

  // Popped off screen: the next push tries its large title afresh, and the
  // list it uncovers is read now, whatever its bar did meanwhile.
  func left() {
    if bare {
      bare = false
      objectWillChange.send()
    }
    cover()
  }

  func cover() {
    guard stacked else { return }
    let next: Bool
    if let list, list.window != nil {
      // Mid-push the title keeps what it arrived with, and grows in once landed.
      if let coordinator = Self.navigation(of: list)?.transitionCoordinator {
        guard !coverLanding else { return }
        coverLanding = true
        let queued = coordinator.animate(alongsideTransition: nil) { [weak self] transition in
          self?.coverLanding = false
          // A swipe back let go early uncovered nothing, so the list still waits.
          if !transition.isCancelled { self?.cover() }
        }
        if queued { return }
        coverLanding = false
      }
      next = false
    } else {
      next = ReadingPosition.barCollapsed(below: Self.collapsedBar) ?? covered
    }
    guard next != covered else { return }
    covered = next
    // Waiting for the next push, the large title is tried afresh.
    if next { bare = false }
    // Landed at its top: the large title grows in over it, as after a hold
    // lets go. A detail come back to a place the reader left keeps it.
    if !next, list.map(Self.scrolled) != true { released = true }
    objectWillChange.send()
  }

  init() {
    bars = NotificationCenter.default.addObserver(forName: ReadingPosition.barChanged, object: nil, queue: .main) {
      [weak self] _ in
      MainActor.assumeIsolated { self?.cover() }
    }
    marks = NotificationCenter.default.addObserver(forName: PageTop.changed, object: nil, queue: .main) {
      [weak self] note in
      MainActor.assumeIsolated {
        if let self, let page = note.object as? UIScrollView, page === self.list { self.settleSoon() }
      }
    }
  }
  private var shown = false
  // A hold let go with the reader at the top, whatever place it restored.
  private var released = false
  private var pinning: Task<Void, Never>?
  weak var position: ReadingPosition?
  private var seen = false
  private(set) var held = false
  // Folded, the detail is pushed over the list. While either waits off
  // screen and the other's bar has collapsed, its title is inline: a large
  // title pushed over a collapsed bar stalls the system's push halfway, and
  // one uncovered at its top by Back freezes the app, the system switching
  // forever between the two heights. Once it has landed on screen, its title
  // grows in.
  private var stacked = false
  private var covered = false
  // The placeholder that keeps a collapsed title from centring is left out,
  // so the system's compact title shows.
  private(set) var bare = false
  private var bars: NSObjectProtocol?
  // A push the cover and the hold each wait on to land.
  private var coverLanding = false
  private var releaseLanding = false
  private var observation: NSKeyValueObservation?

  func large(_ large: Bool, position: ReadingPosition?, stacked: Bool) -> Bool {
    if stacked != self.stacked {
      self.stacked = stacked
      if stacked {
        // A detail that starts to wait after the list's bar collapsed reads
        // it now, before a push in the same turn starts.
        if list?.window == nil { covered = ReadingPosition.barCollapsed(below: Self.collapsedBar) ?? false }
        DispatchQueue.main.async { [weak self] in self?.cover() }
      } else {
        // Unfolded beside the list, nothing covers the detail, and its
        // collapsed title keeps its placeholder again.
        covered = false
        if bare {
          bare = false
          DispatchQueue.main.async { [weak self] in self?.objectWillChange.send() }
        }
      }
    }
    if self.position !== position {
      self.position = position
      position?.settled = { [weak self] in
        if let self, let list = self.list { self.release(list) }
      }
    }
    if large != seen {
      seen = large
      // Only a list the reader left scrolled, or one about to be restored,
      // holds; a list opening at its top shows its large title at once.
      held = large && (position?.placed == true || list.map(Self.scrolled) == true)
      observe()
    }
    let showing = large && !held && !covered
    if showing != shown {
      shown = showing
      if showing {
        pin()
        holdPage()
      }
    }
    return showing
  }

  // A list the system lays out under a collapsed bar keeps that offset when
  // its title turns large, which reads as scrolled and leaves the title
  // collapsed. For a moment after it opens or its title turns large, a list
  // with no place to restore that the reader has not touched is kept at its
  // top, under the whole title, once the bar has grown into it. A page
  // restores its own place, so it is held by `settlePage` instead.
  private func pin() {
    pinning?.cancel()
    // A title not yet showing keeps its release for when it shows.
    guard shown else { return }
    let atTop = released
    released = false
    pinning = Task { @MainActor [weak self] in
      var sized = false
      var pulled = false
      var pulling = 0
      for _ in 0..<60 {
        try? await Task.sleep(for: .milliseconds(16))
        guard !Task.isCancelled, let self, self.shown else { return }
        // Off screen, the bar is the other column's.
        guard let list = self.list, list.window != nil else { continue }
        if !(list is UICollectionView) || !atTop && self.position?.placed == true { return }
        if list.isTracking || list.isDecelerating { return }
        // A bar laid out inline before its title turned large can stay
        // collapsed over a list at its top; sizing it lets the large title in,
        // and failing that, a pull past the top, as the reader's pull does.
        if list.contentOffset.y <= 1 - list.adjustedContentInset.top, let bar = Self.bar(of: list),
          bar.frame.height < Self.collapsedBar {
          if !sized {
            sized = true
            bar.sizeToFit()
            list.layoutIfNeeded()
          } else if !pulled {
            pulled = true
            list.setContentOffset(
              CGPoint(x: list.contentOffset.x, y: -list.adjustedContentInset.top - 120), animated: false)
            continue
          }
        }
        let top = -list.adjustedContentInset.top
        let collapsed = Self.bar(of: list).map { $0.frame.height < Self.collapsedBar } ?? false
        if pulled, collapsed {
          // The bar grows into its large title while the pull lasts: hold it
          // until the title is in, or a moment at most, then back to the top.
          if pulling < 12 {
            pulling += 1
            continue
          }
          // A folded detail landed under a bar that would not grow, whether
          // or not the list took the pull: the system's compact title names
          // it rather than none.
          if self.stacked, !self.bare {
            self.bare = true
            self.objectWillChange.send()
          }
        }
        if pulled, list.contentOffset.y < top - 1 {
          list.setContentOffset(CGPoint(x: list.contentOffset.x, y: top), animated: false)
        } else if list.contentOffset.y > top + 1, list.contentOffset.y < top + 120 {
          list.setContentOffset(CGPoint(x: list.contentOffset.x, y: top), animated: false)
        }
      }
    }
  }

  // A column's first frame is drawn before its props arrive, so its bar lays out inline and stays collapsed once its title turns large, until `pin` sizes it a few frames later and the list jumps down under the title. A list showing its large title at its top, with no place to restore, sizes its bar as it lays out, so the first frame the reader sees already stands under the whole title.
  private func growBar(of list: UIScrollView) {
    guard shown, position?.placed != true, !list.isTracking, !list.isDecelerating,
      list.contentOffset.y <= 1 - list.adjustedContentInset.top, let bar = Self.bar(of: list),
      bar.frame.height < Self.collapsedBar
    else { return }
    bar.sizeToFit()
    list.layoutIfNeeded()
  }

  // A list can lay out before the bar over it is there, such as an open note's after a relaunch, and again as its text lands: it then stands exactly the bar's height down, its first line under the bar. One the reader has not moved goes back to its top. A list under a large title is `pin`'s.
  private func watchTop() {
    guard let list = list as? UICollectionView else {
      topObservation = nil
      return
    }
    topObservation = list.observe(\.contentOffset, options: .initial) { [weak self] _, _ in
      // After the layout that moved it.
      DispatchQueue.main.async { self?.uncover() }
    }
  }

  private func uncover() {
    guard let list = list as? UICollectionView, !seen, position?.placed != true, !list.isTracking, !list.isDecelerating,
      let bar = Self.bar(of: list), !bar.isHidden
    else { return }
    let top = -list.adjustedContentInset.top
    guard bar.frame.height > 1, abs(list.contentOffset.y - top - bar.frame.height) <= 1 else { return }
    list.setContentOffset(CGPoint(x: list.contentOffset.x, y: top), animated: false)
  }

  // The column laid out. A fold moves a page to the other panel without
  // remounting it, and the system lays it out again under a collapsed bar, so
  // a new width holds the page afresh.
  func laidOut() {
    guard let list else { return }
    if list is UICollectionView {
      growBar(of: list)
      uncover()
      cover()
      return
    }
    if list.bounds.width != width {
      width = list.bounds.width
      holdPage()
    } else {
      settleSoon()
    }
  }

  // A page standing at its first line opens under its whole large title. The
  // hold settles on the page's own events — it laid out, it scrolled, it
  // marked its place — rather than for a while, so a page that marks its place
  // late is held then. It lets go when the reader takes the page, and never
  // acts while the page's place is a later line: a restore is never undone.
  // A title the system collapses again after it came in is recovered again,
  // a few times at most, so the hold never fights the system.
  private func holdPage() {
    guard let list, !(list is UICollectionView) else { return }
    pageHeld = true
    pageSized = false
    pagePull = .none
    pageRecoveries = 0
    settleSoon()
  }

  private func watchPage() {
    pageHeld = false
    guard let list, !(list is UICollectionView) else {
      pageObservation = nil
      return
    }
    pageObservation = list.observe(\.contentOffset) { [weak self] _, _ in
      MainActor.assumeIsolated { self?.settleSoon() }
    }
  }

  // Once per turn of the main loop, after the change that asked has laid out.
  private func settleSoon() {
    guard pageHeld, !settleQueued else { return }
    settleQueued = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.settleQueued = false
      self.settlePage()
    }
  }

  private func settlePage() {
    guard pageHeld, shown, let list, PageTop.opensAtTop(list), let bar = Self.bar(of: list) else { return }
    if list.isTracking || list.isDecelerating {
      pageHeld = false
      return
    }
    let top = -list.adjustedContentInset.top
    // The pull let the large title in: back to the top under it.
    if pagePull == .pending {
      pagePull = .done
      if list.contentOffset.y < top - 1 {
        list.setContentOffset(CGPoint(x: list.contentOffset.x, y: top), animated: false)
      }
      return
    }
    guard list.contentOffset.y <= top + 1 else { return }
    if bar.frame.height >= Self.collapsedBar {
      // The title is in: ready to recover it once more, should the system collapse it again.
      if pageSized {
        pageSized = false
        pagePull = .none
        pageRecoveries += 1
      }
      return
    }
    guard pageRecoveries < Self.recoveries else { return }
    // A bar laid out inline before its title turned large can stay collapsed
    // over a page at its top; sizing it lets the large title in, and failing
    // that, a pull past the top, as the reader's pull does.
    if !pageSized {
      pageSized = true
      bar.sizeToFit()
      list.layoutIfNeeded()
      if bar.frame.height >= Self.collapsedBar { return settleSoon() }
    }
    guard pagePull == .none else { return }
    pagePull = .pending
    list.setContentOffset(CGPoint(x: list.contentOffset.x, y: top - 60), animated: false)
  }

  private func observe() {
    guard held, let list else {
      observation = nil
      return
    }
    observation = list.observe(\.contentOffset) { [weak self] list, _ in
      MainActor.assumeIsolated { self?.release(list) }
    }
    // A list that is at the top with nothing to restore lets go at once.
    DispatchQueue.main.async { [weak self, weak list] in
      if let list { self?.release(list) }
    }
  }

  private func release(_ list: UIScrollView) {
    guard held, list === self.list, list.window != nil, position?.resuming != true, !Self.scrolled(list) else { return }
    // A column still being pushed lets its title go once it has landed.
    if let coordinator = Self.navigation(of: list)?.transitionCoordinator {
      guard !releaseLanding else { return }
      releaseLanding = true
      let queued = coordinator.animate(alongsideTransition: nil) { [weak self, weak list] _ in
        self?.releaseLanding = false
        if let list { self?.release(list) }
      }
      if queued { return }
      releaseLanding = false
    }
    held = false
    released = true
    observation = nil
    objectWillChange.send()
  }

  // How often a page's title is recovered before the hold leaves the bar to the system.
  private static let recoveries = 3

  private static let collapsedBar = ReadingPosition.collapsedBar

  private static func bar(of list: UIScrollView) -> UINavigationBar? {
    navigation(of: list)?.navigationBar
  }

  private static func navigation(of list: UIScrollView) -> UINavigationController? {
    var responder: UIResponder? = list
    while let current = responder, !(current is UIViewController) {
      responder = current.next
    }
    return (responder as? UIViewController)?.navigationController
  }

  private static func scrolled(_ list: UIScrollView) -> Bool {
    list.contentOffset.y > 1 - list.adjustedContentInset.top
  }
}

// Hands the column's list to its title hold whenever the column lays out.
private struct ListFinder: UIViewRepresentable {
  let hold: TitleHold
  @Environment(\.readingPosition) private var position

  final class Probe: UIView {
    weak var hold: TitleHold?
    weak var position: ReadingPosition?
    private var refinding: NSObjectProtocol?

    override init(frame: CGRect) {
      super.init(frame: frame)
      refinding = NotificationCenter.default.addObserver(forName: ReadingPosition.refind, object: nil, queue: nil) {
        [weak self] _ in
        MainActor.assumeIsolated { self?.refind() }
      }
    }

    required init?(coder: NSCoder) {
      fatalError("init(coder:) is not supported")
    }

    deinit {
      if let refinding { NotificationCenter.default.removeObserver(refinding) }
    }

    // The column's list as it stands now: content that swapped its list, such as placeholder rows for the rows that landed, attaches the new one.
    func refind() {
      guard window != nil else { return }
      let list = columnScrollView
      position?.attach(list)
      hold?.list = list
    }

    // A folded detail popped off screen tries its large title afresh on the next push. One that comes on screen may not lay out again, so its title is asked for here.
    override func didMoveToWindow() {
      super.didMoveToWindow()
      // After the update that removed it.
      let left = window == nil
      DispatchQueue.main.async { [weak hold] in left ? hold?.left() : hold?.cover() }
    }

    override func layoutSubviews() {
      super.layoutSubviews()
      let list = columnScrollView
      position?.attach(list)
      hold?.list = list
      hold?.laidOut()
    }
  }

  func makeUIView(context: Context) -> Probe {
    let view = Probe()
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ view: Probe, context: Context) {
    view.hold = hold
    view.position = position
    // After this update lays out, the column's content may stand on a new list.
    DispatchQueue.main.async { [weak view] in view?.refind() }
  }
}

private extension UIView {
  // The first scroll view in the column that holds this view: its list.
  var columnScrollView: UIScrollView? {
    var responder: UIResponder? = self
    while let current = responder, !(current is UIViewController) {
      responder = current.next
    }
    guard let root = (responder as? UIViewController)?.view else { return nil }
    var queue = [root]
    while !queue.isEmpty {
      let node = queue.removeFirst()
      if let scroll = node as? UIScrollView { return scroll }
      queue.append(contentsOf: node.subviews)
    }
    return nil
  }
}

// Keeps a list's reading place across a fold where no split does.
struct ListPlace: UIViewRepresentable {
  let position: ReadingPosition
  // Whether a tap at the very top leads to the list's start. Where the list runs up to the edge with the clock beside it, such a tap opens a row, which must not lose the place.
  let leads: Bool

  final class Probe: UIView {
    weak var position: ReadingPosition?
    var leads = true

    // The nearest list: two may stand side by side on one page.
    private var list: UICollectionView? {
      var around = superview
      while let view = around {
        if let found = Self.first(in: view) { return found }
        around = view.superview
      }
      return nil
    }

    private static func first(in view: UIView) -> UICollectionView? {
      if let list = view as? UICollectionView { return list }
      return view.subviews.lazy.compactMap(first(in:)).first
    }

    override func layoutSubviews() {
      super.layoutSubviews()
      let list = list
      list?.scrollsToTop = leads
      position?.attach(list)
    }
  }

  func makeUIView(context: Context) -> Probe {
    let view = Probe()
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ view: Probe, context: Context) {
    view.position = position
    view.leads = leads
    DispatchQueue.main.async { [weak view] in view?.setNeedsLayout() }
  }
}
