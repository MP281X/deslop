import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// Where a column's toolbar item sits.
enum PaneToolbarPlacement: String, Enumerable {
  case largeSubtitle
  case primaryAction
  case principal
  case topBarLeading
  case topBarTrailing

  var placement: ToolbarItemPlacement {
    switch self {
    case .largeSubtitle: .largeSubtitle
    case .primaryAction: .primaryAction
    case .principal: .principal
    case .topBarLeading: .topBarLeading
    case .topBarTrailing: .topBarTrailing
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
  @Field var title = ""
}

// One column of the split: its content under its title and toolbar. The structure is the same whatever the column's title and items, so a fold, a rotation or an action arriving never rebuilds the list under it, which would send it back to the top.
struct PaneColumnView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneColumnProps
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
        ForEach(items) { item in
          ToolbarItem(placement: item.view.props.placement.placement) { item.view }
            .visibilityPriority(item.view.props.prominent ? .high : .automatic)
        }
      }
    } else {
      titled.toolbar {
        ForEach(items) { item in
          ToolbarItem(placement: item.view.props.placement.placement) { item.view }
        }
      }
    }
#else
    titled.toolbar {
      ForEach(items) { item in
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
    .navigationTitle(props.title)
    // The props arrive after a fold, so a large title held over from the cover
    // would lay the list out under it and cost the open list its top margin.
    .navigationBarTitleDisplayMode(hold.large(props.large && !beside, resuming: position?.resuming == true) ? .large : .inline)
    // The rail remains available when the scrolled list loses its title.
    // Keep the detail's bar and back button even while it scrolls.
    .toolbarVisibility(hold.held && position?.isSidebar == true ? .hidden : .automatic, for: .navigationBar)
    .background(ListFinder(hold: hold))
  }

  private var content: [any ExpoSwiftUI.AnyChild] {
    (props.children ?? []).filter { !($0.childView is ItemView) }
  }

  private var items: [Item] {
    (props.children ?? []).compactMap { child in
      (child.childView as? ItemView).map { Item(id: child.childIdentity, view: $0) }
    }
  }
}

// A restored list can get its title before the list itself attaches. Keep
// the title collapsed until the user scrolls back to the top, just as on
// the cover display before the fold.
@MainActor
private final class TitleHold: ObservableObject {
  weak var list: UIScrollView? {
    didSet { if list !== oldValue { observe() } }
  }
  private var seen = false
  private(set) var held = false
  private var observation: NSKeyValueObservation?

  func large(_ large: Bool, resuming: Bool) -> Bool {
    if large != seen {
      seen = large
      held = large && (resuming || list.map(Self.scrolled) == true)
      observe()
    }
    return large && !held
  }

  private func observe() {
    observation = held
      ? list?.observe(\.contentOffset) { [weak self] list, _ in
        MainActor.assumeIsolated { self?.release(list) }
      }
      : nil
  }

  private func release(_ list: UIScrollView) {
    guard held, !Self.scrolled(list) else { return }
    held = false
    observation = nil
    objectWillChange.send()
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
      hold?.list = list
      position?.attach(list)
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
