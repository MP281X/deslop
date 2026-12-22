import CoreImage
import ExpoModulesCore
import PDFKit
import SwiftUI

public final class TripsTicketModule: Module {
    public func definition() -> ModuleDefinition {
        Name("TripsTicket")
        View(TripsHomeView.self)
        AsyncFunction("codes") { (uri: String) -> [[String: String]] in
            guard let url = URL(string: uri), url.isFileURL, let data = try? Data(contentsOf: url) else { return [] }
            return TicketCodes.read(data, pdf: url.pathExtension == "pdf").map {
                ["src": $0.png.base64EncodedString(), "text": $0.text]
            }
        }
    }
}

// A photograph has no PDF media box. Fit its upright dimensions to the
// current pane and let the scroll view own pinch, pan and double-tap.
private final class PhotoScroll: UIScrollView, UIScrollViewDelegate {
    private let photo = UIImageView()
    private var fitted = CGSize.zero

    init(image: UIImage, label: String) {
        super.init(frame: .zero)
        delegate = self
        photo.image = image
        // VoiceOver reads the ticket's name; an image loaded from a file is otherwise read as its path.
        photo.isAccessibilityElement = true
        photo.accessibilityLabel = label
        photo.accessibilityTraits = .image
        photo.frame = CGRect(origin: .zero, size: image.size)
        contentSize = image.size
        addSubview(photo)
        let tap = UITapGestureRecognizer(target: self, action: #selector(toggleZoom))
        tap.numberOfTapsRequired = 2
        addGestureRecognizer(tap)
    }

    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != fitted, bounds.width > 0, bounds.height > 0,
              let size = photo.image?.size, size.width > 0, size.height > 0 else { return }
        let factor = fitted == .zero ? 1 : zoomScale / minimumZoomScale
        let center = fitted == .zero ? CGPoint(x: 0.5, y: 0.5) : CGPoint(
            x: (contentOffset.x + fitted.width / 2) / photo.frame.width,
            y: (contentOffset.y + fitted.height / 2) / photo.frame.height
        )
        fitted = bounds.size
        let fit = min(bounds.width / size.width, bounds.height / size.height)
        maximumZoomScale = max(1, fit * 6)
        minimumZoomScale = fit
        zoomScale = factor * fit
        scrollViewDidZoom(self)
        func offset(_ fraction: CGFloat, _ length: CGFloat, _ viewport: CGFloat) -> CGFloat {
            guard length > viewport else { return (length - viewport) / 2 }
            return min(length - viewport, max(0, fraction * length - viewport / 2))
        }
        contentOffset = CGPoint(x: offset(center.x, photo.frame.width, bounds.width),
                                y: offset(center.y, photo.frame.height, bounds.height))
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { photo }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        let x = max(0, (bounds.width - photo.frame.width) / 2)
        let y = max(0, (bounds.height - photo.frame.height) / 2)
        contentInset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
    }

    @objc private func toggleZoom() {
        setZoomScale(zoomScale > minimumZoomScale ? minimumZoomScale : minimumZoomScale * 2, animated: true)
    }
}

// PDFKit's automatic scale fits width in landscape. Keep the whole ticket
// visible on entry, preserving any additional pinch zoom through a fold.
private final class TicketPDF: PDFView {
    private var fitted = CGSize.zero
    private var fit: CGFloat = 0

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != fitted, bounds.width > 0, bounds.height > 0,
              let page = currentPage ?? document?.page(at: 0) else { return }
        let size = page.bounds(for: displayBox).size
        guard size.width > 0, size.height > 0 else { return }
        fitted = bounds.size
        let factor = fit > 0 ? max(1, scaleFactor / fit) : 1
        let rotated = page.rotation % 180 != 0
        fit = min(bounds.width / (rotated ? size.height : size.width),
                  bounds.height / (rotated ? size.width : size.height))
        minScaleFactor = fit
        maxScaleFactor = max(12, fit * 6)
        scaleFactor = min(maxScaleFactor, fit * factor)
    }
}

struct TicketPages: UIViewRepresentable {
    let url: URL
    // What VoiceOver reads for the ticket: its name, never the file it was saved to.
    let label: String

    func makeUIView(context: Context) -> UIView {
        if url.pathExtension == "jpg", let image = UIImage(contentsOfFile: url.path) {
            return PhotoScroll(image: image, label: label)
        }
        let view = TicketPDF()
        view.backgroundColor = .clear
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        view.document = PDFDocument(url: url)
        guard let document = view.document, !document.isLocked, document.pageCount > 0 else {
            let error = UILabel()
            error.text = "Couldn’t open this ticket."
            error.textAlignment = .center
            error.numberOfLines = 0
            error.frame = view.bounds
            error.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(error)
            return view
        }
        view.displaysPageBreaks = false
        if document.pageCount == 1 { view.displayMode = .singlePage }
        return view
    }

    // Only a new file creates a new PDFView. Live board edits leave its zoom and page alone.
    func updateUIView(_ view: UIView, context: Context) {}
}
