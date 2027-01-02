import ExpoModulesCore
import ExpoUI
import Network
internal import React
import SwiftUI
import UIKit
import WidgetKit

// Expo’s Module superclass is not Sendable. All mutable state stays on the main actor.
@MainActor public final class DeslopComponentsModule: Module, @unchecked Sendable {
  private var monitor: Task<Void, Never>?
  private var folds: FoldWatch?

  private func connect() {
    monitor?.cancel()
    monitor = Task { [weak self] in
      var previous: NWInterface?
      var started = false
      for await path in NWPathMonitor() {
        guard !Task.isCancelled, let self else { return }
        // Best first, so one that only stands by behind it changes nothing.
        let ways = path.status == .satisfied ? path.availableInterfaces : []
        let way = ways.first { $0.type != .other } ?? ways.first
        if started, previous != way, way != nil {
          PictureLoad.wake()
          NotificationCenter.default.post(name: .deslopReconnected, object: nil)
          self.sendEvent("reconnected")
        }
        started = true
        previous = way
      }
    }
  }

  nonisolated public func definition() -> ModuleDefinition {
    Name("DeslopComponents")
    Constant("nativeVersion") { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String }
    Constant("linkScheme") { () -> String? in
      let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
      return (types?.first?["CFBundleURLSchemes"] as? [String])?.first
    }
    AsyncFunction("readSession") { try KeychainSession(app: .main).secret() }.runOnQueue(Snapshot.queue)
    AsyncFunction("writeSession") { (secret: String?) in
      try KeychainSession(app: .main).write(secret)
      Task { @MainActor in PictureLoad.wake() }
    }.runOnQueue(Snapshot.queue)
    AsyncFunction("confirmSessionOwner") { (owner: String, secret: String?) in
      try KeychainSession(app: .main).confirm(owner: owner, for: secret)
    }.runOnQueue(Snapshot.queue)
    AsyncFunction("clearKeptPictures") { try KeptPictures.clear() }.runOnQueue(Snapshot.queue)
    AsyncFunction("prepareOfflineFiles") { (folder: String) throws in
      try Snapshot.prepare(folder)
    }.runOnQueue(Snapshot.queue)
    AsyncFunction("readSnapshot") { (app: String, entry: String, promise: Promise) throws in
      let snapshot = try Snapshot(app, entry)
      do {
        promise.resolve(try snapshot.read())
      } catch CocoaError.fileReadNoPermission {
        // Before first unlock, leave the queue free for the session and any wipe. Subscribe before checking:
        // the phone may have unlocked since the failed read. Read the file afresh once; a real denial must fail.
        Task { @MainActor in
          let available = NotificationCenter.default.notifications(named: UIApplication.protectedDataDidBecomeAvailableNotification)
          if !UIApplication.shared.isProtectedDataAvailable {
            for await _ in available { break }
          }
          Snapshot.queue.async {
            do { promise.resolve(try snapshot.read()) } catch { promise.reject(error) }
          }
        }
      }
    }.runOnQueue(Snapshot.queue)
    AsyncFunction("writeSnapshot") { (app: String, entry: String, value: String?) throws in
      try Snapshot(app, entry).write(value)
    }.runOnQueue(Snapshot.queue)

    AsyncFunction("readBatteryReports") { try Battery.read() }.runOnQueue(Battery.queue)
    AsyncFunction("dropBatteryReports") { (names: [String]) in try Battery.drop(names) }.runOnQueue(Battery.queue)

    AsyncFunction("reloadWidgets") { WidgetCenter.shared.reloadAllTimelines() }

    AsyncFunction("takeLaunch") { () async -> Double? in await Launch.take() }

    AsyncFunction("mayRestart") { () async -> Bool in await mayRestart() }

    AsyncFunction("isIdle") { () async -> Bool in await isIdle() }

    Events("reconnected", "folded")
    OnStartObserving("folded") {
      DispatchQueue.main.async { [self] in
        self.folds?.stop()
        self.folds = FoldWatch { [weak self] in self?.sendEvent("folded", $0) }
      }
    }
    OnStopObserving("folded") { DispatchQueue.main.async { self.folds?.stop(); self.folds = nil } }
    OnDestroy { DispatchQueue.main.async { self.monitor?.cancel(); self.folds?.stop(); self.folds = nil } }
    OnAppEntersForeground { DispatchQueue.main.async { PictureLoad.wake() } }
    OnAppEntersBackground {
      DispatchQueue.main.async { self.folds?.stop() }
      // What was just seen or changed in the app stands on the Home Screen too.
      WidgetCenter.shared.reloadAllTimelines()
    }
    OnStartObserving("reconnected") { DispatchQueue.main.async { self.connect() } }
    OnStopObserving("reconnected") { DispatchQueue.main.async { self.monitor?.cancel(); self.monitor = nil } }

    ExpoUIView(RemoteImageView.self)
    ExpoUIView(WallView.self)
    ExpoUIView(TileListView.self)
    ExpoUIView(SidebarPageView.self)
    ExpoUIView(PagePartView.self)
    ExpoUIView(TableView.self)

    // Never unregistered: after an update reload the old module is destroyed after the new one registered, and would remove it.
    OnCreate {
      // Every app's tint is the text colour, so nothing the system draws falls back to blue; colour belongs to state and identity, which set their own.
      DispatchQueue.main.async {
        UIWindow.appearance().tintColor = .label
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
          for window in scene.windows { window.tintColor = .label }
        }
        HingeMotion.shared.attach(afresh: false)
      }
      ViewModifierRegistry.register("readerChrome") { params, appContext, eventDispatcher in
        try ReaderChrome(from: params, appContext: appContext, eventDispatcher: eventDispatcher)
      }
    }
  }
}

// What the app's address opens stands there again after a restart.
private struct Reopens: UIViewRepresentable {
  static let tag = 0xDE5

  func makeUIView(context: Context) -> UIView {
    let view = UIView()
    view.tag = Self.tag
    return view
  }

  func updateUIView(_ view: UIView, context: Context) {}
}

public extension Transaction {
  // What opens while nobody looks, as after a restart, already stands there when they come back.
  @MainActor static func seen(_ animation: Animation? = nil) -> Transaction {
    var change = Transaction(animation: animation)
    change.disablesAnimations = UIApplication.shared.applicationState == .background
    return change
  }
}

public extension View {
  func reopens() -> some View { background(Reopens().accessibilityHidden(true)) }
}

// What stands over the app's pages, such as a ticket or an alert, also while it closes.
@MainActor func presented() -> [UIViewController] {
  UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).compactMap(\.rootViewController)
    .flatMap { sequence(first: $0) { $0.presentedViewController }.dropFirst() }
}

// Whether the app in front may start again at once: nothing stands open over it that the start would close, and nobody types.
@MainActor private func isIdle() -> Bool {
  let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
  return UIApplication.shared.applicationState == .active
    && presented().allSatisfy { $0.view.viewWithTag(Reopens.tag) != nil } && !windows.contains(where: types)
}

@MainActor private func types(in view: UIView) -> Bool {
  (view is UITextInput && view.isFirstResponder) || view.subviews.contains(where: types)
}

// Two seconds after leaving the screen, whether the app may start again: still out of sight, with nothing open over it that the start would close for good, such as a ticket, a question, a picker or a sign-in.
@MainActor private func mayRestart() async -> Bool {
  let app = UIApplication.shared
  // iOS would suspend the app halfway through the start.
  var awake = UIBackgroundTaskIdentifier.invalid
  @MainActor func end() {
    guard awake != .invalid else { return }
    app.endBackgroundTask(awake)
    awake = .invalid
  }
  awake = app.beginBackgroundTask(expirationHandler: end)
  try? await Task.sleep(for: .seconds(2))
  guard app.applicationState == .background, presented().allSatisfy({ $0.view.viewWithTag(Reopens.tag) != nil }) else { end(); return false }
  Task {
    try? await Task.sleep(for: .seconds(13))
    end()
  }
  Reading.leave()
  return true
}

nonisolated struct ReaderChrome: ViewModifier, Record {
  @Field var hidden: Bool = false
  @State private var claim = UUID()
  var eventDispatcher: EventDispatcher?

  init() {}

  init(from params: Dict, appContext: AppContext, eventDispatcher: EventDispatcher) throws {
    try self = .init(from: params, appContext: appContext)
    self.eventDispatcher = eventDispatcher
  }

  @MainActor func body(content: Content) -> some View {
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

  func makeUIView(context: Context) -> ReaderBackSwipeView { ReaderBackSwipeView(onBack: onBack) }

  func updateUIView(_ view: ReaderBackSwipeView, context: Context) {
    view.onBack = onBack
    view.watchPager()
  }

  static func dismantleUIView(_ view: ReaderBackSwipeView, coordinator: ()) { view.remove() }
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

  func makeUIView(context: Context) -> ReaderSwipeBackView { ReaderSwipeBackView(enabled: enabled) }

  func updateUIView(_ view: ReaderSwipeBackView, context: Context) { view.enabled = enabled }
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
@MainActor private func navigationController(containing view: UIView) -> UINavigationController? {
  guard let root = view.window?.rootViewController else { return nil }
  return findNavigation(in: root, containing: view)
}

@MainActor private func findNavigation(in controller: UIViewController, containing view: UIView) -> UINavigationController? {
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

