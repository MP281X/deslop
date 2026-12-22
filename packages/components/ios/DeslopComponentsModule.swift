import ExpoModulesCore
import ExpoUI
import Network
internal import React
import SwiftUI
import UIKit

public class DeslopComponentsModule: Module {
  private var monitor: NWPathMonitor?
  private var offline = false

  public func definition() -> ModuleDefinition {
    Name("DeslopComponents")
    AsyncFunction("prepareOfflineFiles") { (folder: String) throws in
      try Snapshot.prepare(folder)
    }.runOnQueue(Snapshot.queue)
    AsyncFunction("readSnapshot") { (app: String, entry: String) throws -> String? in
      try Snapshot(app, entry).read()
    }.runOnQueue(Snapshot.queue)
    AsyncFunction("writeSnapshot") { (app: String, entry: String, value: String?) throws in
      try Snapshot(app, entry).write(value)
    }.runOnQueue(Snapshot.queue)

    Events("reconnected")
    OnStartObserving("reconnected") {
      let monitor = NWPathMonitor()
      self.monitor = monitor
      monitor.pathUpdateHandler = { [weak self, weak monitor] path in
        guard let self, let monitor, monitor === self.monitor else { return }
        let unavailable = path.status != .satisfied
        if self.offline && !unavailable { self.sendEvent("reconnected") }
        self.offline = unavailable
      }
      monitor.start(queue: .main)
    }
    OnStopObserving("reconnected") {
      self.monitor?.cancel()
      self.monitor = nil
      self.offline = false
    }

    ExpoUIView(RemoteImageView.self)
    ExpoUIView(MirrorChartView.self)
    ExpoUIView(TrendTrackView.self)
    ExpoUIView(MeterRingView.self)
    ExpoUIView(PaneSplitView.self)
    ExpoUIView(PaneColumnView.self)
    ExpoUIView(PaneToolbarItemView.self)
    ExpoUIView(PaneRowView.self)
    ExpoUIView(FlowStackView.self)
    ExpoUIView(RowListView.self)
    ExpoUIView(SidebarPageView.self)
    ExpoUIView(PagePartView.self)

    // Never unregistered: after an update reload the old module is destroyed after the new one registered, and would remove it.
    OnCreate {
      // Every app's tint is the text colour, so nothing the system draws falls back to blue; colour belongs to state and identity, which set their own.
      DispatchQueue.main.async {
        UIWindow.appearance().tintColor = .label
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
          for window in scene.windows { window.tintColor = .label }
        }
      }
      ViewModifierRegistry.register("readerChrome") { params, appContext, eventDispatcher in
        try ReaderChrome(from: params, appContext: appContext, eventDispatcher: eventDispatcher)
      }
      ViewModifierRegistry.register("searchScopes") { params, appContext, eventDispatcher in
        try SearchScopes(from: params, appContext: appContext, eventDispatcher: eventDispatcher)
      }
      ViewModifierRegistry.register("keyboardDismiss") { params, appContext, _ in
        try KeyboardDismiss(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("meterTrack") { _, _, _ in
        MeterTrack()
      }
      ViewModifierRegistry.register("meterRows") { _, _, _ in
        MeterRows()
      }
      ViewModifierRegistry.register("timelineMark") { params, appContext, _ in
        try TimelineMark(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("paneList") { params, appContext, _ in
        try PaneList(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("pageRoom") { params, appContext, _ in
        try PageRoom(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("pageTail") { _, _, _ in
        PageTail()
      }
      ViewModifierRegistry.register("rowAnchor") { params, appContext, _ in
        try RowAnchor(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("fittedSheet") { params, appContext, _ in
        try FittedSheet(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("writeHaptic") { params, appContext, _ in
        try WriteHaptic(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("largeContentViewer") { _, _, _ in
        LargeContentViewer()
      }
    }
  }
}

// A control that keeps its size at any reader's text size, as the system's tab bar does, shows its label enlarged on a long press at the accessibility sizes.
struct LargeContentViewer: ViewModifier {
  func body(content: Content) -> some View {
    content.accessibilityShowsLargeContentViewer()
  }
}

struct ReaderChrome: ViewModifier, Record {
  @Field var hidden: Bool = false
  @State private var claim = UUID()
  var eventDispatcher: EventDispatcher?

  init() {}

  init(from params: Dict, appContext: AppContext, eventDispatcher: EventDispatcher) throws {
    try self = .init(from: params, appContext: appContext)
    self.eventDispatcher = eventDispatcher
  }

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
      // A hidden bar also hides the system's edge swipe back; the reader needs it to pop the chapter.
      .background(ReaderSwipeBack(enabled: hidden).accessibilityHidden(true))
      // The system's own edge swipe cannot see a synthesized one, so the reader completes it as the app's back.
      .background(
        ReaderBackSwipe(onBack: { eventDispatcher?(["readerBack": [:]]) }).accessibilityHidden(true)
      )
      // VoiceOver's escape scrub is the swipe's equivalent while the bars, and their back button, are hidden.
      .accessibilityAction(.escape) { eventDispatcher?(["readerBack": [:]]) }
  }
}

// The system pops a pushed page on a swipe from the leading edge, but a page pager under it claims that swipe first and turns the page; this takes the swipe, keeps the pager still, and lets the app go back.
private struct ReaderBackSwipe: UIViewRepresentable {
  let onBack: () -> Void

  func makeUIView(context: Context) -> ReaderBackSwipeView {
    ReaderBackSwipeView(onBack: onBack)
  }

  func updateUIView(_ view: ReaderBackSwipeView, context: Context) {
    view.onBack = onBack
    view.watchPager()
  }

  static func dismantleUIView(_ view: ReaderBackSwipeView, coordinator: ()) {
    view.remove()
  }
}

private final class ReaderBackSwipeView: UIView, UIGestureRecognizerDelegate {
  var onBack: () -> Void
  private var pan: EdgePan?
  private weak var top: UIViewController?

  init(onBack: @escaping () -> Void) {
    self.onBack = onBack
    super.init(frame: .zero)
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    watchPager()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard let window, pan == nil else { return }
    let pan = EdgePan(target: self, action: #selector(swiped(_:)))
    pan.delegate = self
    pan.maximumNumberOfTouches = 1
    window.addGestureRecognizer(pan)
    self.pan = pan
    DispatchQueue.main.async { self.watchPager() }
  }

  // The pager waits for the edge swipe, so an edge drag goes back instead of turning the page.
  func watchPager() {
    guard let pan, let pager = paging else { return }
    pager.panGestureRecognizer.require(toFail: pan)
  }

  func remove() {
    if let pan {
      pan.view?.removeGestureRecognizer(pan)
    }
    pan = nil
  }

  private var navigation: UINavigationController? {
    guard window != nil else { return nil }
    return navigationController(containing: self)
  }

  private var paging: UIScrollView? {
    guard let window else { return nil }
    return Self.pager(in: window)
  }

  private static func pager(in view: UIView) -> UIScrollView? {
    if let scroll = view as? UIScrollView, scroll.contentSize.width > scroll.bounds.width,
       scroll.contentSize.height <= scroll.bounds.height + 1, scroll.isScrollEnabled {
      return scroll
    }
    return view.subviews.lazy.compactMap(pager(in:)).first
  }

  override func gestureRecognizerShouldBegin(_ pan: UIGestureRecognizer) -> Bool {
    // Any drag from the screen's leading edge, where the system's back swipe starts; the direction it takes decides the rest.
    (pan as? EdgePan).map { $0.start.x <= 24 } ?? false
  }

  @objc private func swiped(_ pan: UIPanGestureRecognizer) {
    switch pan.state {
    case .began:
      top = navigation?.topViewController
    case .ended:
      let moved = pan.translation(in: window).x
      let velocity = pan.velocity(in: window).x
      let navigation = navigation
      // A pop the system already ran takes the reader away; a second back would leave the split.
      let popped = navigation?.transitionCoordinator != nil || navigation?.topViewController !== top
      if !popped, moved > 60 || velocity > 300 {
        onBack()
      }
    default:
      break
    }
  }
}

// A pan that remembers where its first touch landed, since by the time it begins the finger has moved.
private final class EdgePan: UIPanGestureRecognizer {
  private(set) var start: CGPoint = .zero

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if let touch = touches.first, let view {
      start = touch.location(in: view)
    }
    super.touchesBegan(touches, with: event)
  }
}

// Turns the system's edge swipe back on while a reader hides the navigation bar, so the swipe pops the chapter rather than turning the page under it.
private struct ReaderSwipeBack: UIViewRepresentable {
  let enabled: Bool

  func makeUIView(context: Context) -> ReaderSwipeBackView {
    ReaderSwipeBackView(enabled: enabled)
  }

  func updateUIView(_ view: ReaderSwipeBackView, context: Context) {
    view.enabled = enabled
  }
}

private final class ReaderSwipeBackView: UIView {
  var enabled: Bool {
    didSet { apply() }
  }

  init(enabled: Bool) {
    self.enabled = enabled
    super.init(frame: .zero)
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    nil
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    apply()
  }

  private func apply() {
    guard enabled, let navigation = navigationController(containing: self) else { return }
    navigation.interactivePopGestureRecognizer?.isEnabled = true
    navigation.interactivePopGestureRecognizer?.delegate = nil
  }
}

// The navigation stack whose pushed page holds this view, which the app's hosting controller wraps.
private func navigationController(containing view: UIView) -> UINavigationController? {
  guard let root = view.window?.rootViewController else { return nil }
  return findNavigation(in: root, containing: view)
}

private func findNavigation(in controller: UIViewController, containing view: UIView) -> UINavigationController? {
  // A deeper one first: the app's root is itself a navigation controller, and the stack holding the page is inside it.
  for child in controller.children {
    if let found = findNavigation(in: child, containing: view) { return found }
  }
  if let presented = controller.presentedViewController,
     let found = findNavigation(in: presented, containing: view) {
    return found
  }
  if let navigation = controller as? UINavigationController,
     view.isDescendant(of: navigation.view) || navigation.view.isDescendant(of: view) {
    return navigation
  }
  return nil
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

