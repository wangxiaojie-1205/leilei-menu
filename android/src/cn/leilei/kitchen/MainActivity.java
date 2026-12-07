package cn.leilei.kitchen;

import android.Manifest;
import android.app.*;
import android.app.job.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import java.io.*;
import java.net.*;
import java.util.*;

public final class MainActivity extends Activity {
    private static final String APP = "https://app.leilei.invalid";
    private WebView web;
    private ValueCallback<Uri[]> picker;
    private final Handler clock = new Handler(Looper.getMainLooper());
    private final Runnable reminders = new Runnable() {
        public void run() { ReminderJob.poll(MainActivity.this, null); clock.postDelayed(this, 10000); }
    };
    private boolean waitingForPermission;
    private String bundleOrigin() {
        String usb = ReleaseConfig.USB_ORIGIN;
        return !usb.isEmpty() && usb.equals(getSharedPreferences("kitchen",0).getString("endpoint","")) ? usb : APP;
    }
    private final class Bridge {
        @JavascriptInterface public String installedVersion(){
            try{android.content.pm.PackageInfo p=getPackageManager().getPackageInfo(getPackageName(),0);return p.versionName+" (build "+p.getLongVersionCode()+")";}catch(Exception e){return "未知版本";}
        }
        @JavascriptInterface public void checkUpdate(){runOnUiThread(()->Updater.check(MainActivity.this,true));}
        @JavascriptInterface public boolean notificationGranted(){return Build.VERSION.SDK_INT<33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED;}
        @JavascriptInterface public String appOrigin() {return bundleOrigin();}
        @JavascriptInterface public String endpoint() {return getSharedPreferences("kitchen",0).getString("endpoint",ReleaseConfig.UPDATE_ORIGIN);}
        @JavascriptInterface public String usbOrigin() {return ReleaseConfig.USB_ORIGIN;}
        @JavascriptInterface public void setEndpoint(String value) {
            if (!value.isEmpty() && !value.equals(ReleaseConfig.USB_ORIGIN)) {
                Uri uri=Uri.parse(value);
                if (!"https".equals(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null || !value.equals("https://"+uri.getAuthority())) return;
            }
            if (!value.equals(endpoint())) {
                getSharedPreferences("kitchen",0).edit().putString("endpoint",value).remove("token").remove("cursor").apply();
                runOnUiThread(()->Updater.check(MainActivity.this));
            }
        }
        @JavascriptInterface public void clearReminders() {
            synchronized(ReminderJob.class) {
                getSharedPreferences("kitchen",0).edit().remove("token").remove("cursor").apply();
                getSystemService(JobScheduler.class).cancel(21);
                getSystemService(NotificationManager.class).cancelAll();
            }
        }
        @JavascriptInterface public boolean canAskForReminders() {
            return Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED
                && (!getSharedPreferences("kitchen",0).getBoolean("askedReminder",false) || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS));
        }
        @JavascriptInterface public void enableReminders(String token) {
            if (endpoint().isEmpty() || !token.matches("[0-9a-f]{64}")) return;
            getSharedPreferences("kitchen",0).edit().putString("endpoint",endpoint()).putString("token",token).apply();
            runOnUiThread(()->{
                if (Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
                    { getSharedPreferences("kitchen",0).edit().putBoolean("askedReminder",true).apply(); requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},41); }
                JobScheduler jobs=getSystemService(JobScheduler.class);
                if(jobs.getPendingJob(21)==null) jobs.schedule(new JobInfo.Builder(21,new ComponentName(MainActivity.this,ReminderJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15*60*1000L).build());
                ReminderJob.poll(MainActivity.this,null);
            });
        }
    }
    public void onCreate(Bundle state) {
        super.onCreate(state);
        SharedPreferences prefs=getSharedPreferences("kitchen",0);
        if (!prefs.getBoolean("accountAuth",false)) {
            new Bridge().clearReminders();
            prefs.edit().putBoolean("accountAuth",true).apply();
        }
        web=new WebView(this);
        android.widget.FrameLayout frame=new android.widget.FrameLayout(this);
        frame.addView(web);setContentView(frame);
        if(Build.VERSION.SDK_INT>=30)getWindow().setDecorFitsSystemWindows(false);
        frame.setOnApplyWindowInsetsListener((v,i)->{v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i.consumeSystemWindowInsets();});
        web.setBackgroundColor(Color.rgb(255,250,247));
        web.getSettings().setJavaScriptEnabled(true);web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.addJavascriptInterface(new Bridge(),"KitchenAndroid");
        web.setWebViewClient(new WebViewClient(){
            public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
                Uri uri=req.getUrl();
                return !bundleOrigin().equals(uri.getScheme()+"://"+uri.getAuthority()) || !"/".equals(uri.getPath());
            }
            public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                Uri uri=req.getUrl();
                if(!bundleOrigin().equals(uri.getScheme()+"://"+uri.getAuthority())) return null;
                String path=uri.getPath();
                // With USB forwarding the bundled page and its API share a loopback origin.
                // Only data requests reach the forwarded port. Documents and scripts stay in the APK.
                if (!APP.equals(bundleOrigin()) && path!=null && (path.startsWith("/api/") || path.startsWith("/dish-images/")))
                    return req.isForMainFrame() ? missing() : null;
                if("/".equals(path)) path="/index.html";
                if(path==null || path.contains("..") || path.contains("\\"))return missing();
                try{
                    String mime=URLConnection.guessContentTypeFromName(path);
                    if(path.endsWith(".js")) mime="application/javascript";
                    if(path.endsWith(".css")) mime="text/css";
                    Map<String,String> headers=new HashMap<>();
                    headers.put("Content-Security-Policy","default-src 'self'; script-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' https:; frame-src 'none'; object-src 'none'; base-uri 'none'");
                    return new WebResourceResponse(mime==null?"application/octet-stream":mime,"UTF-8",200,"OK",headers,getAssets().open(path.substring(1)));
                }catch(IOException ex){return missing();}
            }
            WebResourceResponse missing(){return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
        });
        web.setWebChromeClient(new WebChromeClient(){
            public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams p){
                if(picker!=null)picker.onReceiveValue(null);picker=cb;
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try{startActivityForResult(intent,7);}catch(ActivityNotFoundException e){picker.onReceiveValue(null);picker=null;}return true;
            }
        });
        web.loadUrl(bundleOrigin()+"/");Updater.check(this);
    }
    protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);
        if(request==7 && picker!=null){picker.onReceiveValue(result==RESULT_OK&&data!=null&&data.getData()!=null?new Uri[]{data.getData()}:null);picker=null;}}
    public void onBackPressed(){web.evaluateJavascript("Boolean(window.kitchenBack && window.kitchenBack())",result->{if(!"true".equals(result))super.onBackPressed();});}
    protected void onResume(){super.onResume();clock.post(reminders);
        if(waitingForPermission && getPackageManager().canRequestPackageInstalls()){waitingForPermission=false;install();}}
    protected void onPause(){clock.removeCallbacks(reminders);super.onPause();}
    void install(){
        if(!getPackageManager().canRequestPackageInstalls()){
            waitingForPermission=true;startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getPackageName())));return;
        }
        Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(UpdateFile.URI,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivity(intent);
    }
}