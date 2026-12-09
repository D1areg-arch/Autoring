# AutoRing for Android (Android Studio project)

This is the AutoRing prototype wrapped with Capacitor, so it builds as an Android app. It is the same working half as the web version: saved stops, live distance, alert radius, and the sound, vibration and full-screen alarm. See the main README for what is not built.

**Not compiled yet.** The project was generated and checked (`cap sync` and `cap doctor` pass, the manifest is valid), but it could not be built where it was made, so the first build happens on your computer. If Android Studio shows an error, send me the text and I will fix it.

## What you need

- Node.js 20 or newer (nodejs.org)
- Android Studio, current version (developer.android.com/studio). It brings its own Java and offers to download the Android SDK on first start.

## Build the APK

1. Unzip the project. Open a terminal in the `autoring-android` folder.
2. Install the packages the Android project points to:
   ```
   npm install
   npx cap sync android
   ```
3. Open the Android project:
   ```
   npx cap open android
   ```
   Or in Android Studio choose **Open** and pick the `android` folder inside `autoring-android`.
4. Wait for **Gradle sync** to finish (the first run downloads a lot, so give it several minutes). If Android Studio offers to update the Android Gradle Plugin or install a missing SDK platform, accept.
5. Menu **Build > Build Bundle(s) / APK(s) > Build APK(s)**. When it finishes, click **locate** in the popup.

The file is `android/app/build/outputs/apk/debug/app-debug.apk`.

## Put it on your phone

- **Send the file:** move `app-debug.apk` to the phone (USB cable, Google Drive, or chat). Open it, and when Android asks, allow **Install unknown apps** for the app you opened it from.
- **Or run from Android Studio:** turn on Developer options and USB debugging on the phone, plug it in, pick it at the top of Android Studio, and press the green Run button.

First launch: allow location. Choose **Precise** and **While using the app**, because the alert needs an accurate position.

## Testing it

1. Stops tab, **Use my current location**, name the stop, **Save this stop**.
2. Trip tab, **Run a simulated ride**. The alarm sounds in about 25 seconds.
3. For a real test, set the stop, walk 500 m away, start a trip alert, and walk back.

## Known limits

- **Screen-off alerts are still not built.** The app keeps the screen on while it is open (the `MainActivity` sets that), but if you lock the phone or switch apps, Android may pause location updates. A real foreground service needs a native location plugin, which is the next step.
- **Debug build only.** `app-debug.apk` is for testing and demos. Publishing on Google Play needs a signed release build.
- **Placeholder icon.** The app uses Capacitor's default icon because no logo was supplied. Swap in your own under `android/app/src/main/res/mipmap-*`.
- **Privacy.** Location and saved stops stay on the device, and Android backup is turned off for the app.

## Changing the app later

Edit the web files in `www/` (they are copies of the web version), then run `npx cap sync android` and build again.

## What was added to the generated project

- `AndroidManifest.xml`: location, vibrate permissions, GPS feature (not required), backup off.
- `MainActivity.java`: keeps the screen on while the app is open.
- `www/`: the AutoRing web app.
- `capacitor.config.json`: app id `com.autoring.app`, name `AutoRing`.
