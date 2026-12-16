import ExpoModulesCore
import UIKit
import UserNotifications

private let deviceToken = Notification.Name("DeslopDeviceToken")

// A tap may launch a cold app before its router exists. Keep only the navigation intent.
@MainActor
private enum ApprovalTap {
  static var pending = false
  static weak var subscriber: NotificationDeviceModule?

  static func deliver() {
    guard pending, let subscriber else { return }
    pending = false
    subscriber.sendEvent("openPeople")
  }
}

public final class NotificationDeviceDelegate: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  public func subscriberDidRegister() {
    if Bundle.main.bundleIdentifier?.split(separator: ".").contains("gateway") == true {
      UNUserNotificationCenter.current().delegate = self
    }
  }

  nonisolated public func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completion: @escaping () -> Void
  ) {
    if response.actionIdentifier == UNNotificationDefaultActionIdentifier,
       response.notification.request.content.userInfo["path"] as? String == "/?section=people" {
      Task { @MainActor in
        ApprovalTap.pending = true
        ApprovalTap.deliver()
      }
    }
    completion()
  }


  public func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken token: Data
  ) {
    NotificationCenter.default.post(name: deviceToken, object: token)
  }
}

// Only installed apps whose server confirms the signed-in person is eligible start listening.
public final class NotificationDeviceModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("DeslopNotificationDevice")
    Events("token", "openPeople")

    OnStartObserving("openPeople") {
      DispatchQueue.main.async {
        ApprovalTap.subscriber = self
        ApprovalTap.deliver()
      }
    }
    OnStopObserving("openPeople") {
      DispatchQueue.main.async {
        if ApprovalTap.subscriber === self { ApprovalTap.subscriber = nil }
      }
    }

    OnStartObserving("token") {
      self.observer = NotificationCenter.default.addObserver(forName: deviceToken, object: nil, queue: .main) { [weak self] notification in
        guard let token = notification.object as? Data else { return }
        self?.sendEvent("token", ["value": token.map { String(format: "%02x", $0) }.joined()])
      }
    }
    OnStopObserving("token") {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }

    AsyncFunction("register") { (quiet: Bool) in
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
