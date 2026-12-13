import CoreLocation
import UIKit

// Only the airport comes from Trips. The fix and the distance never leave this request.
@MainActor
final class TransferLocation: NSObject, CLLocationManagerDelegate {
    private var manager: CLLocationManager?
    private let airport: CLLocation
    private let name: String
    private weak var presenter: UIViewController?
    private var timeout: Task<Void, Never>?
    private var requested = false

    init(latitude: Double, longitude: Double, name: String, presenter: UIViewController) {
        self.airport = CLLocation(latitude: latitude, longitude: longitude)
        self.name = name
        self.presenter = presenter
        super.init()
        let manager = CLLocationManager()
        self.manager = manager
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.delegate = self
        if manager.authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
        } else {
            checkPermission()
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in self.checkPermission() }
    }

    private func checkPermission() {
        guard let manager, presenter != nil, !requested else { return }
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            guard UIApplication.shared.applicationState == .active else {
                // The system permission sheet may still be closing.
                timeout?.cancel()
                timeout = Task { @MainActor [weak self] in
                    try? await Task.sleep(for: .milliseconds(500))
                    if !Task.isCancelled, UIApplication.shared.applicationState == .active { self?.checkPermission() }
                }
                return
            }
            requested = true
            manager.requestLocation()
            timeout = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(15))
                if !Task.isCancelled { self?.finish("A reliable location is unavailable.") }
            }
        case .notDetermined:
            break
        default:
            finish("Allow location access in Settings to check this distance.")
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let fix = locations.last else { return }
        Task { @MainActor in
            guard fix.horizontalAccuracy > 0, fix.horizontalAccuracy <= 200,
                  abs(fix.timestamp.timeIntervalSinceNow) < 60 else {
                self.finish("A reliable location is unavailable.")
                return
            }
            let distance = fix.distance(from: self.airport)
            let label = distance < 500 ? "Within 500 m" : "About \((distance / 1000).formatted(.number.precision(.fractionLength(1)))) km"
            self.finish("\(label) from the airport reference point in a straight line. This does not measure walking distance to a gate.")
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in self.finish("A reliable location is unavailable.") }
    }

    private func finish(_ message: String) {
        timeout?.cancel()
        manager?.delegate = nil
        manager?.stopUpdatingLocation()
        manager = nil
        defer { presenter = nil }
        guard let presenter, presenter.viewIfLoaded?.window != nil,
              UIApplication.shared.applicationState == .active else { return }
        let alert = UIAlertController(title: name, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        presenter.present(alert, animated: true)
    }
}
