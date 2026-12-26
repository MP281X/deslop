import ExpoModulesCore
import UIKit
import UserNotifications

private let deviceToken = Notification.Name("DeslopDeviceToken")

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

public final class NotificationDeviceDelegate: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  public func subscriberDidRegister() {
    // Before launch finishes, so a cold tap is not lost, even the first after an update.
    UNUserNotificationCenter.current().delegate = self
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
    if response.actionIdentifier == UNNotificationDefaultActionIdentifier,
      let path = response.notification.request.content.userInfo["path"] as? String {
      Task { @MainActor in
        NotificationTap.pending = path
        NotificationTap.deliver()
      }
    }
    completion()
  }

  public func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken token: Data
  ) {
    let value = token.map { String(format: "%02x", $0) }.joined()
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

    AsyncFunction("register") {
      #if !targetEnvironment(simulator)
      UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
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
