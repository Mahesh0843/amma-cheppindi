package app.cheppindi;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;

/** Shows the website's pages from inside the app. Only "/api/" goes to the server. */
public class MainActivity extends Activity {
  static final String HOST = "amma-cheppindi.pages.dev";
  private static final Map<String, String> TYPES = Map.of("html", "text/html", "js", "text/javascript", "css", "text/css", "json", "application/json",
      "webmanifest", "application/manifest+json", "png", "image/png", "mp3", "audio/mpeg");

  /** The same as public/_headers gives the website. */
  private static final String RULES = "default-src 'self'; media-src 'self' blob:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

  private WebView web;
  private Phone phone;
  private ValueCallback<Uri[]> chosen;

  @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    web = new WebView(this);
    web.setOnApplyWindowInsetsListener((v, insets) -> {
      android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
      v.setPadding(0, 0, 0, 0);
      ((android.view.ViewGroup.MarginLayoutParams) v.getLayoutParams()).setMargins(bars.left, bars.top, bars.right, bars.bottom);
      v.requestLayout();
      return WindowInsets.CONSUMED;
    });
    setContentView(web);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    phone = new Phone(this);
    web.addJavascriptInterface(phone, "Phone");
    web.setWebViewClient(new Pages());
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (chosen != null) chosen.onReceiveValue(null);
        chosen = callback;
        try { startActivityForResult(params.createIntent(), 1); } catch (ActivityNotFoundException e) { chosen = null; return false; }
        return true;
      }
    });
    if (Build.VERSION.SDK_INT >= 33) {
      // Going back must not close the app, because that would stop the assistant.
      getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> moveTaskToBack(true));
      requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 2);
    }
    web.loadUrl("https://" + HOST + "/");
  }

  @Override protected void onActivityResult(int request, int result, Intent data) {
    if (request != 1 || chosen == null) return;
    chosen.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
    chosen = null;
  }

  /** Before Android 13. Later versions use the callback set in onCreate. */
  @SuppressLint("GestureBackNavigation")
  @SuppressWarnings("deprecation")
  @Override public void onBackPressed() { moveTaskToBack(true); }

  @Override protected void onDestroy() {
    phone.close();
    web.destroy();
    super.onDestroy();
  }

  void run(String script) { web.post(() -> web.evaluateJavascript(script, null)); }

  void later(Runnable what, int ms) { new Handler(Looper.getMainLooper()).postDelayed(what, ms); }

  void open(Intent intent) { try { startActivity(intent); } catch (ActivityNotFoundException ignored) { } }

  private class Pages extends WebViewClient {
    /** Only our own page may load here, because it can reach the phone. */
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
      Uri to = request.getUrl();
      if (HOST.equals(to.getHost()) && "/".equals(to.getPath())) return false;
      open(new Intent("tel".equals(to.getScheme()) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, to));
      return true;
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
      Uri from = request.getUrl();
      String path = from.getPath() == null ? "/" : from.getPath();
      if (!HOST.equals(from.getHost()) || path.startsWith("/api/")) return null;
      String file = path.equals("/") ? "index.html" : path.substring(1);
      String type = TYPES.getOrDefault(file.substring(file.lastIndexOf('.') + 1), "application/octet-stream");
      Map<String, String> headers = Map.of("cache-control", "no-store", "content-security-policy", RULES);
      try {
        return new WebResourceResponse(type, type.startsWith("text/") || type.contains("json") ? "utf-8" : null, 200, "OK", headers, getAssets().open(file));
      } catch (IOException missing) {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", headers, new ByteArrayInputStream(new byte[0]));
      }
    }
  }
}
