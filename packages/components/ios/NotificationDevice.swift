import ExpoModulesCore
import UIKit
import UserNotifications

private let deviceToken = Notification.Name("DeslopDeviceToken")
// The push token and the app's button endpoint, saved when the app registers, so a button pressed while the app is closed still reaches its server.
private let tokenKey = "DeslopNotificationToken"
private let actionsKey = "DeslopNotificationActions"

// A tap may launch a cold app before its router exists. Keep only the path it opens.
@MainActor
private enum NotificationTap {
  static var pending: String?
  static weak var subscriber: NotificationDeviceModule?

  static func deliver() {
    guard let path = pending, let subscriber else { return }
    pending = nil
    subscriber.sendEvent("open", ["path": path])
  }
}

// The button sets a server names as a notice's `actions`, each the category `deslop.<set>`. Buttons that change access ask for Face ID or the passcode first.
private enum NotificationButtons {
  static func categories() -> Set<UNNotificationCategory> {
    func button(_ id: String, _ title: String, _ symbol: String, _ options: UNNotificationActionOptions = []) -> UNNotificationAction {
      UNNotificationAction(identifier: id, title: title, options: options, icon: UNNotificationActionIcon(systemImageName: symbol))
    }
    let mute = button("mute", "Mute 1 h", "bell.slash")
    let sets: [String: [UNNotificationAction]] = [
      "mute": [mute],
      "crash": [button("open", "Open in Scope", "waveform.path.ecg", [.foreground]), mute],
      "access": [
        button("approve", "Approve", "checkmark", [.authenticationRequired]),
        button("deny", "Deny", "xmark", [.destructive, .authenticationRequired]),
      ],
      "session": [button("sign-out", "Sign out", "rectangle.portrait.and.arrow.right", [.destructive, .authenticationRequired])],
      "retry": [button("retry", "Retry", "arrow.clockwise")],
    ]
    return Set(sets.map { UNNotificationCategory(identifier: "deslop.\($0.key)", actions: $0.value, intentIdentifiers: []) })
  }

  static func install() {
    let center = UNUserNotificationCenter.current()
    center.delegate = NotificationDeviceDelegate.shared
    center.setNotificationCategories(categories())
  }
}

public final class NotificationDeviceDelegate: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  // The notification center holds its delegate weakly.
  nonisolated(unsafe) static var shared: NotificationDeviceDelegate?

  public func subscriberDidRegister() {
    NotificationDeviceDelegate.shared = self
    // Only an app that registered for Deslop notifications takes over the delegate, before launch finishes so a cold tap is not lost.
    if UserDefaults.standard.string(forKey: actionsKey) != nil { NotificationButtons.install() }
  }

  // The app on screen shows no banner of its own: the notification only goes to Notification Center.
  nonisolated public func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completion([.list])
  }

  nonisolated public func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completion: @escaping () -> Void
  ) {
    let info = response.notification.request.content.userInfo
    switch response.actionIdentifier {
    case UNNotificationDefaultActionIdentifier:
      if let path = info["path"] as? String {
        Task { @MainActor in
          NotificationTap.pending = path
          NotificationTap.deliver()
        }
      } else if let link = (info["link"] as? String).flatMap(URL.init(string:)) {
        Task { @MainActor in UIApplication.shared.open(link) }
      }
      completion()
    case "open":
      if let link = (info["link"] as? String).flatMap(URL.init(string:)) {
        Task { @MainActor in UIApplication.shared.open(link) }
      }
      completion()
    case UNNotificationDismissActionIdentifier:
      completion()
    default:
      Self.send(action: response.actionIdentifier, notice: info["id"] as? String, completion: completion)
    }
  }

  // The server checks the token's registration with Gateway, then acts; the phone waits for its answer before iOS suspends it.
  private static func send(action: String, notice: String?, completion: @escaping () -> Void) {
    let defaults = UserDefaults.standard
    guard let notice, let token = defaults.string(forKey: tokenKey),
          let url = defaults.string(forKey: actionsKey).flatMap(URL.init(string:)),
          let body = try? JSONSerialization.data(withJSONObject: ["action": action, "notice": notice, "token": token])
    else { return completion() }
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    request.httpBody = body
    URLSession.shared.dataTask(with: request) { _, _, _ in completion() }.resume()
  }

  public func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken token: Data
  ) {
    let value = token.map { String(format: "%02x", $0) }.joined()
    if UserDefaults.standard.string(forKey: actionsKey) != nil {
      UserDefaults.standard.set(value, forKey: tokenKey)
    }
    NotificationCenter.default.post(name: deviceToken, object: value)
  }

  // A silent push withdraws a notification whose incident ended without a recovery, such as a request handled elsewhere.
  public func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completion: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    guard let withdrawn = userInfo["withdraw"] as? String else { return completion(.noData) }
    let center = UNUserNotificationCenter.current()
    center.getDeliveredNotifications { delivered in
      let ids = delivered.map(\.request).filter {
        $0.identifier == withdrawn || $0.content.userInfo["id"] as? String == withdrawn
      }.map(\.identifier)
      center.removeDeliveredNotifications(withIdentifiers: ids)
      completion(ids.isEmpty ? .noData : .newData)
    }
  }
}

// Only installed apps whose server confirms the signed-in person is eligible start listening.
public final class NotificationDeviceModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("DeslopNotificationDevice")
    Events("token", "open")

    OnStartObserving("open") {
      DispatchQueue.main.async {
        NotificationTap.subscriber = self
        NotificationTap.deliver()
      }
    }
    OnStopObserving("open") {
      DispatchQueue.main.async {
        if NotificationTap.subscriber === self { NotificationTap.subscriber = nil }
      }
    }

    OnStartObserving("token") {
      self.observer = NotificationCenter.default.addObserver(forName: deviceToken, object: nil, queue: .main) { [weak self] notification in
        guard let token = notification.object as? String else { return }
        self?.sendEvent("token", ["value": token])
      }
    }
    OnStopObserving("token") {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }

    AsyncFunction("register") { (quiet: Bool, actions: String) in
      UserDefaults.standard.set(actions, forKey: actionsKey)
      DispatchQueue.main.async { NotificationButtons.install() }
      #if !targetEnvironment(simulator)
      let permissions: UNAuthorizationOptions = quiet ? [.alert] : [.alert, .sound]
      UNUserNotificationCenter.current().requestAuthorization(options: permissions) { granted, _ in
        if granted {
          DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
      }
      #endif
    }
  }

  deinit {
    if let observer { NotificationCenter.default.removeObserver(observer) }
  }
}
