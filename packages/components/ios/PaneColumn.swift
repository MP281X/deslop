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
    ForEach(content, id: \.childIdentity) { child in
      let view: any View = child.childView
      AnyView(view)
    }
    .safeAreaInset(edge: .top, spacing: 0) {
      ForEach(items.filter { $0.view.props.placement == .range }) { item in
        item.view
          .padding(.horizontal, 16)
          .padding(.vertical, 6)
          // Keep the picker opaque over scrolling rows without tinting the title or Duo's status rail.
          .background(Color(uiColor: .systemGroupedBackground), ignoresSafeAreaEdges: .top)
      }
    }
    .toolbar {
      // A large title never collapses into a centred one: scrolled, or held collapsed across a fold, the bar keeps only its actions.
      if props.large {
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
    hold.large(props.large, position: position)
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
        pin()
      }
    }
  }
  private var width: CGFloat = 0
  private var shown = false
  // A hold let go with the reader at the top, whatever place it restored.
  private var released = false
  private var pinning: Task<Void, Never>?
  weak var position: ReadingPosition?
  private var seen = false
  private(set) var held = false
  private var observation: NSKeyValueObservation?

  func large(_ large: Bool, position: ReadingPosition?) -> Bool {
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
    let showing = large && !held
    if showing != shown {
      shown = showing
      if showing { pin() }
    }
    return showing
  }

  // A list the system lays out under a collapsed bar keeps that offset when
  // its title turns large, which reads as scrolled and leaves the title
  // collapsed. For a moment after it opens or its title turns large, a list
  // with no place to restore that the reader has not touched is kept at its
  // top, under the whole title, once the bar has grown into it. A scrolling
  // page restores its own place, so it is held at its top only while that
  // place is its first line, and only from its top: a restore is never undone.
  private func pin() {
    pinning?.cancel()
    let atTop = released
    released = false
    pinning = Task { @MainActor [weak self] in
      var sized = false
      var pulled = false
      for _ in 0..<60 {
        try? await Task.sleep(for: .milliseconds(16))
        guard !Task.isCancelled, let self, self.shown else { return }
        guard let list = self.list else { continue }
        let page = !(list is UICollectionView)
        if page ? !PageTop.opensAtTop(list) : !atTop && self.position?.placed == true { return }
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
              CGPoint(x: list.contentOffset.x, y: -list.adjustedContentInset.top - 60), animated: false)
            continue
          }
        }
        let top = -list.adjustedContentInset.top
        if pulled, list.contentOffset.y < top - 1 {
          list.setContentOffset(CGPoint(x: list.contentOffset.x, y: top), animated: false)
        } else if !page, list.contentOffset.y > top + 1, list.contentOffset.y < top + 120 {
          list.setContentOffset(CGPoint(x: list.contentOffset.x, y: top), animated: false)
        }
      }
    }
  }

  // A fold moves a page to the other panel without remounting it, and the
  // system lays it out again under a collapsed bar, so a page standing at its
  // first line is held at its top again whenever its width changes.
  func resized() {
    guard let list, !(list is UICollectionView), list.bounds.width != width else { return }
    width = list.bounds.width
    pin()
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
    guard held, list === self.list, position?.resuming != true, !Self.scrolled(list) else { return }
    held = false
    released = true
    observation = nil
    objectWillChange.send()
  }

  // Taller than an inline bar, shorter than one showing its large title.
  private static let collapsedBar: CGFloat = 70

  private static func bar(of list: UIScrollView) -> UINavigationBar? {
    var responder: UIResponder? = list
    while let current = responder, !(current is UIViewController) {
      responder = current.next
    }
    return (responder as? UIViewController)?.navigationController?.navigationBar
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

    override func layoutSubviews() {
      super.layoutSubviews()
      let list = columnScrollView
      position?.attach(list)
      hold?.list = list
      hold?.resized()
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
