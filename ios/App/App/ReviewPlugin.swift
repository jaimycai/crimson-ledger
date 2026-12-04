import Foundation
import Capacitor
import StoreKit

// Vraagt om een App Store-beoordeling. Apple bepaalt zelf of en wanneer het venster
// verschijnt (hooguit drie keer per jaar). Vanuit JS:
// Capacitor.Plugins.InAppReview.requestReview() (zie App.maybeAskReview).
// Vanaf iOS 16 AppStore.requestReview(in:); SKStoreReviewController is sinds iOS 18 verouderd.
// Of het venster verscheen, ziet de app niet: iOS 26 tekent het buiten de app (getest 30-11-2026).
@objc(ReviewPlugin)
public class ReviewPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ReviewPlugin"
    public let jsName = "InAppReview"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requestReview", returnType: CAPPluginReturnPromise)
    ]

    @objc func requestReview(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let scene = UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene {
                if #available(iOS 16.0, *) {
                    AppStore.requestReview(in: scene)
                } else {
                    SKStoreReviewController.requestReview(in: scene)
                }
            }
            call.resolve()
        }
    }
}
