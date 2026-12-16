import ExpoModulesCore
import PDFKit
import SwiftUI

public final class TripsTicketModule: Module {
    public func definition() -> ModuleDefinition {
        Name("TripsTicket")
        View(TripsTicketView.self)
    }
}

final class TripsTicketProps: ExpoSwiftUI.ViewProps {
    @Field var uri = ""
}

// A photograph has no PDF media box. Fit its upright dimensions to the
// current pane and let the scroll view own pinch, pan and double-tap.
private final class PhotoScroll: UIScrollView, UIScrollViewDelegate {
    private let photo = UIImageView()
    private var fitted = CGSize.zero

    init(image: UIImage) {
        super.init(frame: .zero)
        delegate = self
        photo.image = image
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
        fitted = bounds.size
        let fit = min(bounds.width / size.width, bounds.height / size.height)
        maximumZoomScale = max(1, fit * 6)
        minimumZoomScale = fit
        zoomScale = factor * fit
        scrollViewDidZoom(self)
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

private struct TicketPages: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> UIView {
        if url.pathExtension == "jpg", let image = UIImage(contentsOfFile: url.path) {
            return PhotoScroll(image: image)
        }
        let view = PDFView()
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
        view.autoScales = true
        view.maxScaleFactor = 12
        return view
    }

    // Only a new file creates a new PDFView. Live board edits leave its zoom and page alone.
    func updateUIView(_ view: UIView, context: Context) {}
}

struct TripsTicketView: ExpoSwiftUI.View {
    @ObservedObject var props: TripsTicketProps

    init(props: TripsTicketProps) {
        self.props = props
    }

    var body: some View {
        if let url = URL(string: props.uri), url.isFileURL {
            GeometryReader { bounds in
                TicketPages(url: url)
                    .id(url)
                    .frame(width: bounds.size.width, height: bounds.size.height)
                    .clipped()
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    ShareLink(item: url)
                }
            }
        }
    }
}
