import UIKit
import UserNotifications

// A share sheet with nothing to see: it queues what was shared and closes at once, and the app sends it. Only a share that cannot be queued stays, to say why.
class ShareAndForgetController: UIViewController {
  private let spinner = UIActivityIndicatorView(style: .large)
  // Set once the sheet closes or says why it cannot, which it does once.
  private var done = false

  override init(nibName: String?, bundle: Bundle?) {
    super.init(nibName: nibName, bundle: bundle)
    modalPresentationStyle = .overFullScreen
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    modalPresentationStyle = .overFullScreen
  }

  // What the alert says first, such as `Not saved`.
  var failure: String { "Not shared" }

  // Copies the share out of the app that shared it and hands its upload to iOS.
  func queue(_ context: NSExtensionContext) async throws {}

  override func viewDidLoad() {
    super.viewDidLoad()
    spinner.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(spinner)
    NSLayoutConstraint.activate([
      spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor), spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
    ])
    guard let context = extensionContext else { return }
    let queueing = Task {
      do {
        try await queue(context)
        if done { return }
        done = true
        context.completeRequest(returningItems: nil)
      } catch { tell(error, in: context) }
    }
    Task {
      // A copy that takes this long, such as a photo still in iCloud, holds the sheet open, which has to show for it.
      try await Task.sleep(for: .seconds(1))
      if !done { spinner.startAnimating() }
      // One the other app never hands over does not hold it for good.
      try await Task.sleep(for: .seconds(29))
      queueing.cancel()
      tell(NotHandedOver(), in: context)
    }
  }

  // The app that shared hears of a cancel, never a success.
  private func tell(_ error: Error, in context: NSExtensionContext) {
    if done { return }
    done = true
    spinner.stopAnimating()
    let alert = UIAlertController(title: failure, message: error.localizedDescription, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in context.cancelRequest(withError: CocoaError(.userCancelled)) })
    present(alert, animated: true)
  }

  // iOS lays every share over a full, filled sheet; cleared, the app that shared stays in view.
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    clearSheet()
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    clearSheet()
  }

  private func clearSheet() {
    for behind in sequence(first: view as UIView, next: \.superview) { behind.backgroundColor = .clear }
  }
}

private struct NotHandedOver: LocalizedError {
  var errorDescription: String? { "The app you shared from did not hand it over. Try again." }
}

// Tells of a queued share that did not arrive, once its sheet is long gone: whichever process iOS gives the answer to says it, and the app lists the share until it is settled.
public enum ShareFailure {
  // For an app that asks for alerts for no other reason; iOS puts the question once.
  public static func ask() {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
  }

  // `waits` says whether the share still does: one settled while iOS took the alert in has it withdrawn again.
  public static func tell(_ id: String, title: String, cause: String, waits: @escaping @Sendable () -> Bool) {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = cause
    content.sound = .default
    // Asked by the share's own id, so a share that fails again replaces its alert.
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "share.\(id)", content: content, trigger: nil)) { _ in
      if !waits() { settled(id) }
    }
  }

  // It arrived after all, or the person let it go; called once the share is gone, so no later alert finds it waiting.
  public static func settled(_ id: String) {
    UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["share.\(id)"])
    UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["share.\(id)"])
  }
}
