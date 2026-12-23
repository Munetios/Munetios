import SwiftUI
import AVFoundation

/// SuperVidPlayer for iPhone and iPad: a full-screen web view with the app layer from web/mobile injected.
@main
struct SuperVidPlayerApp: App {
    @StateObject private var model = WebModel()

    init() {
        // Video sound plays with the ring switch on silent, like every video app
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
    }

    var body: some Scene {
        WindowGroup {
            WebScreen(model: model)
                .ignoresSafeArea()
                .background(model.background.ignoresSafeArea())
                .preferredColorScheme(model.barScheme)
                .onOpenURL { model.open($0) }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { if let url = $0.webpageURL { model.open(url) } }
        }
    }
}
