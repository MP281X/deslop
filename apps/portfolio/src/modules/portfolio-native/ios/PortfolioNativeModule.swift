import ExpoModulesCore
import UIKit

public final class PortfolioNativeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PortfolioNative")

    // The CV arrives as HTML from the app's own bundle, so the system print sheet opens with no connection. Cancelling is not a failure.
    AsyncFunction("print") { (html: String, title: String, promise: Promise) in
      let info = UIPrintInfo.printInfo()
      info.jobName = title
      info.outputType = .general
      let controller = UIPrintInteractionController.shared
      controller.printInfo = info
      controller.printFormatter = UIMarkupTextPrintFormatter(markupText: html)
      controller.present(animated: true) { _, _, error in
        if let error {
          promise.reject("ERR_PRINT", error.localizedDescription)
        } else {
          promise.resolve(nil)
        }
      }
    }.runOnQueue(.main)
  }
}
