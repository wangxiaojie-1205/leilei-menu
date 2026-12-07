package cn.leilei.kitchen;
import android.app.AlertDialog;
import android.content.pm.*;
import android.widget.Toast;
import java.io.*;
import java.net.*;
import java.security.*;
import java.util.*;
import org.json.*;
final class Updater {
    private static final java.util.concurrent.atomic.AtomicBoolean busy=new java.util.concurrent.atomic.AtomicBoolean();
    static void check(MainActivity a){check(a,false);}
    static void check(MainActivity a,boolean manual){
        String origin=ReleaseConfig.UPDATE_ORIGIN.isEmpty() ? a.getSharedPreferences("kitchen",0).getString("endpoint","") : ReleaseConfig.UPDATE_ORIGIN;
        if(origin.isEmpty() || !origin.startsWith("https://"))return;
        if(!busy.compareAndSet(false,true))return;
        new Thread(()->{try{
            JSONObject release=Network.json(origin+"/app/version.json"+(manual?"?t="+System.currentTimeMillis():""),"");
            long version=Long.parseLong(release.getString("versionCode"));
            if(version<=0)throw new JSONException("Invalid build");
            PackageInfo current=a.getPackageManager().getPackageInfo(a.getPackageName(),PackageManager.GET_SIGNATURES);

            String path=release.getString("apk"),hash=release.getString("sha256");
            if(!path.matches("/[a-zA-Z0-9_./-]+\\.apk") || path.contains("..") || path.startsWith("//") || !hash.matches("[a-fA-F0-9]{64}"))throw new JSONException("Invalid update");
            if(version<=current.getLongVersionCode()){
                busy.set(false);
                if(manual)a.runOnUiThread(()->Toast.makeText(a,"已是最新版本",Toast.LENGTH_SHORT).show());
                return;
            }
            a.runOnUiThread(()->{if(a.isFinishing()||a.isDestroyed()){busy.set(false);return;}new AlertDialog.Builder(a).setTitle("发现新版本 "+release.optString("versionName")).setMessage("当前："+current.versionName+" ("+current.getLongVersionCode()+")\n新版："+release.optString("versionName")+" ("+version+")\n"+release.optString("release_notes",release.optString("notes","")))
                .setOnCancelListener(d->busy.set(false)).setNegativeButton("稍后",(d,w)->busy.set(false)).setPositiveButton("立即更新",(d,w)->download(a,origin+path,hash,version,current)).show();});
        }catch(Exception e){busy.set(false);
            String message=e instanceof SocketTimeoutException?"检查超时":e instanceof IOException?"网络连接失败":"更新清单无效";
            if(manual)a.runOnUiThread(()->Toast.makeText(a,message+"，请重试",Toast.LENGTH_LONG).show());}}).start();
    }
    private static void download(MainActivity a,String url,String hash,long version,PackageInfo current){
        android.app.ProgressDialog progress=new android.app.ProgressDialog(a);
        progress.setTitle("正在下载更新");progress.setProgressStyle(android.app.ProgressDialog.STYLE_HORIZONTAL);
        progress.setCancelable(false);progress.setMax(100);progress.show();
        new Thread(()->{File tmp=null;try{
            tmp=File.createTempFile("apk-",".tmp",a.getCacheDir());MessageDigest sha=MessageDigest.getInstance("SHA-256");
            HttpURLConnection c=Network.open(url);
            try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(tmp)){
                byte[] buf=new byte[32768];int count;long total=0,length=c.getContentLengthLong();int last=-1;
                while((count=in.read(buf))!=-1){if((total+=count)>120*1024*1024)throw new IOException("安装包过大");sha.update(buf,0,count);out.write(buf,0,count);int pct=length>0?(int)(100*total/length):-1;if(pct!=last){last=pct;a.runOnUiThread(()->progress.setProgress(pct));}}
            }finally{c.disconnect();}
            StringBuilder actual=new StringBuilder();for(byte b:sha.digest())actual.append(String.format(Locale.ROOT,"%02x",b));
            PackageInfo candidate=a.getPackageManager().getPackageArchiveInfo(tmp.getPath(),PackageManager.GET_SIGNATURES);
            if(!actual.toString().equalsIgnoreCase(hash) || candidate==null || !current.packageName.equals(candidate.packageName) ||
                candidate.getLongVersionCode()!=version || !Arrays.equals(current.signatures,candidate.signatures))throw new IOException("版本或签名校验失败");
            if(!tmp.renameTo(new File(a.getCacheDir(),"update.apk")))throw new IOException("保存失败");
            a.runOnUiThread(a::install);
        }catch(Exception e){a.runOnUiThread(()->Toast.makeText(a,"更新失败："+e.getMessage(),Toast.LENGTH_LONG).show());}finally{busy.set(false);a.runOnUiThread(()->{if(!a.isDestroyed())progress.dismiss();});if(tmp!=null)tmp.delete();}}).start();
    }
}