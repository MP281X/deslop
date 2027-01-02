import ExpoModulesCore
import ExpoUI
import SwiftUI

final class PagePartProps: UIBaseViewProps {
  // Over everything, such as an alert; else the page itself.
  @Field var over = false
}

// One part of the page, drawn by the page that holds it.
struct PagePartView: ExpoSwiftUI.View {
  @ObservedObject var props: PagePartProps
  @State private var waits = true

  init(props: PagePartProps) {
    self.props = props
  }

  var body: some View {
    // iOS drops an alert asked for while something else stands there or still closes, such as the save it is about.
    if props.over, waits {
      Color.clear.task {
        while !presented().isEmpty, (try? await Task.sleep(for: .milliseconds(50))) != nil {}
        waits = Task.isCancelled
      }
    } else {
      Children()
    }
  }
}

final class SidebarPageProps: UIBaseViewProps {
  @Field var items = ""
  @Field var selected = ""
  @Field var account = ""
  @Field var notice = ""
  // The app and its server are different versions, as JSON.
  @Field var mismatch = ""
  @Field var accent = ""
  // Each completed write as one haptic: the count grows by one per write, the feedback says how the last one ended.
  @Field var writeCount = 0
  @Field var writeFeedback = "success"
  var onOpen = EventDispatcher()
  var onRetry = EventDispatcher()
  var onSignIn = EventDispatcher()
  var onSignOut = EventDispatcher()
}

// `SidebarPage` for an app that draws its page from Effect.
struct SidebarPageView: ExpoSwiftUI.View {
  @ObservedObject var props: SidebarPageProps
  @State private var items: [SidebarItem] = []
  @State private var account: SidebarAccount?
  @State private var returns = 0

  init(props: SidebarPageProps) {
    self.props = props
  }

  private typealias PartView = UIBaseView<PagePartProps, PagePartView>

  private var parts: [PartView] { (props.children ?? []).compactMap { $0.childView as? PartView } }

  var body: some View {
    SidebarPage(
      account: account, notice: props.notice.isEmpty ? nil : props.notice, items: items, selected: props.selected,
      accent: Color(token: props.accent) ?? .primary, open: open, retry: { props.onRetry([:]) },
      signIn: { props.onSignIn([:]) }, signOut: { props.onSignOut([:]) }
    ) { _ in
      parts.first { !$0.props.over }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemGroupedBackground))
        .environment(\.pageReturns, returns)
        .versionBar(VersionMismatch(prop: props.mismatch)) { props.onRetry([:]) }
    }
    .background { ForEach(Array(parts.filter(\.props.over).enumerated()), id: \.offset) { $1.id(ObjectIdentifier($1.props)) } }
    .onChange(of: props.items, initial: true) { items = [SidebarItem](prop: $1) ?? [] }
    .onChange(of: props.account, initial: true) { account = SidebarAccount(prop: $1) }
    .sensoryFeedback(trigger: props.writeCount) { _, _ in props.writeFeedback == "error" ? .error : .success }
  }

  private func open(_ id: String) {
    if id == props.selected { return returns += 1 }
    props.onOpen(["selection": [id]])
  }
}
