import ExpoModulesCore
import UIKit

public final class StashAppSubscriber: ExpoAppDelegateSubscriber {
  private var shareSessions: [String: URLSession] = [:]

  public func application(
    _ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    guard let store = try? ShareStore(app: .main), let id = store.uploads.id(ofSession: identifier) else {
      completionHandler()
      return
    }
    shareSessions[identifier] = store.uploads.session(id) { [weak self] _ in
      self?.shareSessions.removeValue(forKey: identifier)?.finishTasksAndInvalidate()
      completionHandler()
    }
  }
}
