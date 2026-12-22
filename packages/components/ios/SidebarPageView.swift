import ExpoModulesCore
import ExpoUI
import SwiftUI

enum PagePart: String, Enumerable {
  // The page itself, in every pose.
  case main
  // Stands beside it where there is room for two.
  case beside
  // Over everything, such as an alert.
  case over
}

final class PagePartProps: UIBaseViewProps {
  @Field var part: PagePart = .main
  // How wide it stands beside the page; without one the two share the width.
  @Field var breadth: Double = 0
}

// One part of the page, drawn by the page that holds it.
struct PagePartView: ExpoSwiftUI.View {
  @ObservedObject var props: PagePartProps

  init(props: PagePartProps) {
    self.props = props
  }

  var body: some View {
    Children()
  }
}

final class SidebarPageProps: UIBaseViewProps {
  @Field var items = ""
  @Field var pictures = ""
  @Field var selected = ""
  @Field var account = ""
  @Field var controls = ""
  @Field var undo = ""
  @Field var accent = ""
  @Field var error = ""
  @Field var healthy = ""
  @Field var warning = ""
  // Each completed write as one haptic: the count grows by one per write, the feedback says how the last one ended.
  @Field var writeCount = 0
  @Field var writeFeedback = "success"
  var onOpen = EventDispatcher()
  var onAct = EventDispatcher()
  var onWants = EventDispatcher()
  var onLost = EventDispatcher()
  var onUndo = EventDispatcher()
  var onSignOut = EventDispatcher()

  var inks: AppInks { AppInks(accent: accent, error: error, healthy: healthy, warning: warning) }
}

// `SidebarPage` for an app that draws its page from Effect.
struct SidebarPageView: ExpoSwiftUI.View {
  @ObservedObject var props: SidebarPageProps
  @State private var items = SidebarItems([])
  @State private var account: SidebarAccount?
  @State private var controls: [SidebarControl] = []
  @State private var pictures: [String: String] = [:]
  // The item chosen in the sidebar, lit at once while its page is on the way.
  @State private var chosen: String?
  @State private var returns = 0
  @State private var wants: ItemWants?

  init(props: SidebarPageProps) {
    self.props = props
  }

  private typealias PartView = UIBaseView<PagePartProps, PagePartView>

  private var parts: [PartView] { (props.children ?? []).compactMap { $0.childView as? PartView } }

  var body: some View {
    SidebarPage(
      account: account, controls: controls, items: items, selected: chosen ?? props.selected, undo: UndoOffer(props.undo), inks: props.inks,
      open: open, act: { props.onAct(["act": $0]) }, bringBack: { props.onUndo(["attempt": $0]) }, signOut: { props.onSignOut([:]) }
    ) { pose in
      page(pose).environment(\.pageReturns, returns)
    }
    .environment(\.itemPictures, pictures)
    .onChange(of: props.pictures, initial: true) { pictures = RowRef.pictures($1) }
    .environment(\.itemWants, wants)
    .environment(\.itemLost, ItemLost { [props] in props.onLost(["id": $0, "picture": $1]) })
    .background { ForEach(Array(parts.filter { $0.props.part == .over }.enumerated()), id: \.offset) { $1 } }
    .onAppear { if wants == nil { wants = ItemWants { [props] keys in props.onWants(["keys": keys]) } } }
    .onChange(of: props.items, initial: true) { items = SidebarItems(rows: RowRef.rows($1)) }
    // A slide passes items whose pages arrive after it has moved on; only the last one's answer counts, or a moment without it.
    .onChange(of: props.selected) { if $1 == chosen { chosen = nil } }
    .task(id: chosen) {
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled { chosen = nil }
    }
    .onChange(of: props.account, initial: true) { account = Self.decoded($1) }
    .onChange(of: props.controls, initial: true) { controls = Self.decoded($1) ?? [] }
    .sensoryFeedback(trigger: props.writeCount) { _, _ in props.writeFeedback == "error" ? .error : .success }
  }

  // The page keeps its identity whether or not something stands beside it, so a fold keeps its scroll and what is open in it.
  private func page(_ pose: PagePose) -> some View {
    let beside = parts.first { $0.props.part == .beside }
    // Each part's cards reach its own edge, so the two stand apart.
    return HStack(spacing: pose.wide && beside != nil ? 32 : 0) {
      parts.first { $0.props.part == .main }.frame(maxWidth: .infinity, maxHeight: .infinity)
      if pose.wide, let beside {
        beside.frame(maxWidth: beside.props.breadth > 0 ? beside.props.breadth : .infinity, maxHeight: .infinity)
      }
    }
    .background(Color(uiColor: .systemGroupedBackground))
  }

  private func open(_ id: String) {
    if id == chosen ?? props.selected { return returns += 1 }
    chosen = id
    props.onOpen(["selection": [id]])
  }

  private static func decoded<Value: Decodable>(_ value: String) -> Value? {
    value.isEmpty ? nil : try? JSONDecoder().decode(Value.self, from: Data(value.utf8))
  }
}
