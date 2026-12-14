import ExpoModulesCore
import ExpoUI
import SwiftUI

// Where a column's toolbar item sits.
enum PaneToolbarPlacement: String, Enumerable {
  case primaryAction
  case principal
  case status
  case topBarLeading
  case topBarTrailing

  var placement: ToolbarItemPlacement {
    switch self {
    case .primaryAction: .primaryAction
    case .principal: .principal
    case .status: .status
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
  @Field var subtitle: String?
  @Field var title = ""
}

// One column of the split: its content under its title and toolbar. The structure is the same whatever the column's title and items, so a fold, a rotation or an action arriving never rebuilds the list under it, which would send it back to the top.
struct PaneColumnView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneColumnProps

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
    .navigationSubtitle(props.subtitle ?? "")
    .navigationBarTitleDisplayMode(props.large ? .large : .inline)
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
