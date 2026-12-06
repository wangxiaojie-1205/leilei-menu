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
    static void check(MainActivity a){
        String origin=ReleaseConfig.UPDATE_ORIGIN.isEmpty() ? a.getSharedPreferences("kitchen",0).getString("endpoint","") : ReleaseConfig.UPDATE_ORIGIN;
        if(origin.isEmpty() || !origin.startsWith("https://"))return;
        new Thread(()->{try{
            JSONObject release=Network.json(origin+"/app/version.json","");
            int version=release.getInt("versionCode");
            PackageInfo current=a.getPackageManager().getPackageInfo(a.getPackageName(),PackageManager.GET_SIGNATURES);
            if(version<=current.getLongVersionCode())return;
            String path=release.getString("apk"),hash=release.getString("sha256");
            if(!path.matches("/[a-zA-Z0-9_./-]+\\.apk") || path.contains("..") || !hash.matches("[a-fA-F0-9]{64}"))return;
            a.runOnUiThread(()->{if(!a.isFinishing()&&!a.isDestroyed())new AlertDialog.Builder(a).setTitle("发现新版本 "+release.optString("versionName")).setMessage("下载并安装蕾蕾菜单更新？")
                .setNegativeButton("以后再说",null).setPositiveButton("下载更新",(d,w)->download(a,origin+path,hash,version,current)).show();});
        }catch(Exception e){android.util.Log.d("Kitchen","暂无可用更新",e);}}).start();
    }
    private static void download(MainActivity a,String url,String hash,long version,PackageInfo current){
        new Thread(()->{File tmp=null;try{
            tmp=File.createTempFile("apk-",".tmp",a.getCacheDir());MessageDigest sha=MessageDigest.getInstance("SHA-256");
            HttpURLConnection c=Network.open(url);
            try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(tmp)){
                byte[] buf=new byte[32768];int count;long total=0;
                while((count=in.read(buf))!=-1){if((total+=count)>120*1024*1024)throw new IOException("安装包过大");sha.update(buf,0,count);out.write(buf,0,count);}
            }finally{c.disconnect();}
            StringBuilder actual=new StringBuilder();for(byte b:sha.digest())actual.append(String.format(Locale.ROOT,"%02x",b));
            PackageInfo candidate=a.getPackageManager().getPackageArchiveInfo(tmp.getPath(),PackageManager.GET_SIGNATURES);
            if(!actual.toString().equalsIgnoreCase(hash) || candidate==null || !current.packageName.equals(candidate.packageName) ||
                candidate.getLongVersionCode()!=version || !Arrays.equals(current.signatures,candidate.signatures))throw new IOException("版本或签名校验失败");
            if(!tmp.renameTo(new File(a.getCacheDir(),"update.apk")))throw new IOException("保存失败");
            a.runOnUiThread(a::install);
        }catch(Exception e){a.runOnUiThread(()->Toast.makeText(a,"更新失败："+e.getMessage(),Toast.LENGTH_LONG).show());}finally{if(tmp!=null)tmp.delete();}}).start();
    }
}