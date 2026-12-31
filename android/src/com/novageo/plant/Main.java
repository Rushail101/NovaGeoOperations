package com.novageo.plant;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.OutputStream;

/** Shows the plant app. The web app keeps itself and the unsent entries on the phone; this adds the camera, downloads, printing and Back. */
public class Main extends Activity {
  static final String HOST = "novageooperations.onrender.com", HOME = "https://" + HOST + "/";
  static final int PICK = 1;
  WebView web;
  ValueCallback<Uri[]> chosen;
  Uri photo;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    if (state != null && state.getString("photo") != null) dropPhoto(Uri.parse(state.getString("photo")));
    web = new WebView(this);
    setContentView(web);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(true);
    web.addJavascriptInterface(new Phone(), "NovaApp");
    web.setWebViewClient(new Pages());
    web.setWebChromeClient(new Files());
    web.loadUrl(HOME);
  }

  @Override protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    if (photo != null) out.putString("photo", photo.toString());
  }
  @Override protected void onPause() { super.onPause(); web.onPause(); }
  @Override protected void onResume() { super.onResume(); web.onResume(); }
  @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }

  @Override public void onBackPressed() {
    web.evaluateJavascript("window.ngBack?ngBack():false", new ValueCallback<String>() {
      @Override public void onReceiveValue(String done) { if (!"true".equals(done)) finish(); }
    });
  }

  void say(final String m) { runOnUiThread(new Runnable() { @Override public void run() { Toast.makeText(Main.this, m, Toast.LENGTH_LONG).show(); } }); }

  /** Only the plant app itself runs in here. Every other address, such as a saved paper, opens in the browser. */
  class Pages extends WebViewClient {
    // No @Override: the build uses Android 6 definitions, and this method came with Android 7. The phone calls it all the same.
    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
      Uri u = r.getUrl();
      if ("https".equals(u.getScheme()) && HOST.equals(u.getHost())) return false;
      if ("blob".equals(u.getScheme())) { say("This paper opens after it has been sent."); return true; }
      if (!r.isForMainFrame()) return false;
      if ("https".equals(u.getScheme()) || "mailto".equals(u.getScheme()) || "tel".equals(u.getScheme())) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { say("No app on this phone can open it."); }
      }
      return true;
    }
    @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
      if (!r.isForMainFrame()) return;
      v.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='background:#0c0d0b;color:#f2f3ec;font:18px sans-serif;padding:15vh 24px'><h2>No internet</h2><p>Open the app once with internet and sign in. After that it also works without.</p><a href='" + HOME + "' style='display:inline-block;margin-top:16px;padding:14px 22px;border-radius:12px;background:#c5f24d;color:#12140a;text-decoration:none;font-weight:bold'>Try again</a>", "text/html", "utf-8", null);
    }
  }

  class Files extends WebChromeClient {
    @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
      if (chosen != null) chosen.onReceiveValue(null);
      chosen = done;
      photo = null;
      Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
          .putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"image/*", "application/pdf"})
          .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
      Intent menu = Intent.createChooser(pick, "Add photo or PDF");
      if (Build.VERSION.SDK_INT >= 29) try {
        ContentValues c = new ContentValues();
        c.put("_display_name", "nova-geo-" + System.currentTimeMillis() + ".jpg");
        c.put("mime_type", "image/jpeg");
        c.put("relative_path", "Pictures/Nova Geo");
        photo = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, c);
        if (photo != null) {
          Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, photo)
              .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
          cam.setClipData(ClipData.newRawUri("", photo));
          menu.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] {cam});
        }
      } catch (RuntimeException e) { photo = null; }
      try { startActivityForResult(menu, PICK); } catch (ActivityNotFoundException e) { finishPick(null); say("No app on this phone can pick a file."); }
      return true;
    }
  }

  void dropPhoto(Uri u) { try { getContentResolver().delete(u, null, null); } catch (RuntimeException e) { /* nothing was left behind */ } }
  boolean hasPicture(Uri u) {
    try (ParcelFileDescriptor f = getContentResolver().openFileDescriptor(u, "r")) { return f != null && f.getStatSize() > 0; } catch (Exception e) { return false; }
  }
  void finishPick(Uri[] l) { ValueCallback<Uri[]> c = chosen; chosen = null; photo = null; if (c != null) c.onReceiveValue(l); }

  @Override protected void onActivityResult(int code, int result, Intent d) {
    super.onActivityResult(code, result, d);
    if (code != PICK) return;
    Uri[] l = null;
    if (result == RESULT_OK && d != null && d.getClipData() != null && d.getClipData().getItemCount() > 0 && !(photo != null && photo.equals(d.getClipData().getItemAt(0).getUri()))) {
      l = new Uri[d.getClipData().getItemCount()];
      for (int i = 0; i < l.length; i++) l[i] = d.getClipData().getItemAt(i).getUri();
    } else if (result == RESULT_OK && d != null && d.getData() != null && !d.getData().equals(photo)) l = new Uri[] {d.getData()};
    if (photo != null) { if (l == null && hasPicture(photo)) l = new Uri[] {photo}; else dropPhoto(photo); }
    finishPick(l);
  }

  /** What the web app may ask of the phone. Called on a background thread. */
  class Phone {
    @JavascriptInterface public String save(String name, String text) {
      if (Build.VERSION.SDK_INT < 29) return "Downloads need Android 10 or newer. Open the app in Chrome for this.";
      Uri u = null;
      try {
        ContentValues c = new ContentValues();
        c.put("_display_name", name);
        c.put("mime_type", "text/csv");
        c.put("relative_path", "Download");
        u = getContentResolver().insert(Uri.parse("content://media/external/downloads"), c);
        try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(text.getBytes("UTF-8")); }
      } catch (Exception e) { if (u != null) dropPhoto(u); return "The file could not be saved on this phone."; }
      final Intent open = Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/csv").putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), "Saved in Downloads. Share it?");
      runOnUiThread(new Runnable() { @Override public void run() { try { startActivity(open); } catch (RuntimeException e) { /* it is in Downloads */ } } });
      return "";
    }
    @JavascriptInterface public void print(final String title) {
      runOnUiThread(new Runnable() { @Override public void run() {
        try { ((PrintManager) getSystemService(Context.PRINT_SERVICE)).print(title, new Paper(web.createPrintDocumentAdapter(title)), new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build()); }
        catch (RuntimeException e) { say("Printing is not possible on this phone."); printed(); }
      } });
    }
  }
  void printed() { web.evaluateJavascript("dispatchEvent(new Event('afterprint'))", null); }

  /** The page goes back to normal only after the print window is closed, because it is drawn again while that is open. */
  class Paper extends PrintDocumentAdapter {
    final PrintDocumentAdapter in;
    Paper(PrintDocumentAdapter a) { in = a; }
    @Override public void onStart() { in.onStart(); }
    @Override public void onLayout(PrintAttributes o, PrintAttributes n, CancellationSignal c, LayoutResultCallback r, Bundle x) { in.onLayout(o, n, c, r, x); }
    @Override public void onWrite(PageRange[] p, ParcelFileDescriptor d, CancellationSignal c, WriteResultCallback r) { in.onWrite(p, d, c, r); }
    @Override public void onFinish() { in.onFinish(); printed(); }
  }
}
