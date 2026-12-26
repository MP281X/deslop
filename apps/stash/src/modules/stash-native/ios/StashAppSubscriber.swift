import DeslopComponents
import ExpoModulesCore
import UIKit

public final class StashAppSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    guard let store = try? ShareStore(app: .main), let id = store.uploads.id(ofSession: identifier) else {
      completionHandler()
      return
    }
    ShareSessions.shared.attach(id, uploads: store.uploads, finished: completionHandler)
  }
}
