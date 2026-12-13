import ExpoModulesCore
import UIKit
import UserNotifications

private let deviceToken = Notification.Name("DeslopDeviceToken")

public final class NotificationDeviceDelegate: ExpoAppDelegateSubscriber {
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
    Events("token")

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(forName: deviceToken, object: nil, queue: .main) { [weak self] notification in
        guard let token = notification.object as? Data else { return }
        self?.sendEvent("token", ["value": token.map { String(format: "%02x", $0) }.joined()])
      }
    }
    OnStopObserving {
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
