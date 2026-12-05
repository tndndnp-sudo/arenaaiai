# pspwlkMT R8 / ProGuard configuration
# Obfuscates & shrinks internal helper classes while preserving WebView JS bridge contracts.

-optimizationpasses 3
-repackageclasses 'p'
-allowaccessmodification

# Keep Android entry points
-keep public class com.pspwlk.mt.MainActivity extends android.app.Activity
-keep public class com.pspwlk.mt.InstallResultReceiver extends android.content.BroadcastReceiver

# Keep all @JavascriptInterface methods & bridge class signature
-keepattributes JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.pspwlk.mt.NativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}

# Remove verbose debug logs in release
-assumenosideeffects class android.util.Log {
    public static int d(...);
    public static int v(...);
}
