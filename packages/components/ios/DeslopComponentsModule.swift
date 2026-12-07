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
    ExpoUIView(PaneSplitView.self)

    // Never unregistered: after an update reload the old module is destroyed after the new one registered, and would remove it.
    OnCreate {
      ViewModifierRegistry.register("readerChrome") { params, appContext, _ in
        try ReaderChrome(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("searchScopes") { params, appContext, eventDispatcher in
        try SearchScopes(from: params, appContext: appContext, eventDispatcher: eventDispatcher)
      }
      ViewModifierRegistry.register("keyboardDismiss") { params, appContext, _ in
        try KeyboardDismiss(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("pagesIgnoreSafeArea") { params, appContext, _ in
        try PagesIgnoreSafeArea(from: params, appContext: appContext)
      }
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
