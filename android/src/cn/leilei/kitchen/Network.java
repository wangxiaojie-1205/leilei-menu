package cn.leilei.kitchen;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.*;
final class Network {
    static HttpURLConnection open(String url) throws IOException{
        if(!url.startsWith("https://") && (ReleaseConfig.USB_ORIGIN.isEmpty() || !url.startsWith(ReleaseConfig.USB_ORIGIN+"/")))throw new IOException("需要 HTTPS");
        HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection();
        c.setInstanceFollowRedirects(false);c.setConnectTimeout(8000);c.setReadTimeout(20000);return c;
    }
    static JSONObject json(String url,String token)throws Exception{
        HttpURLConnection c=open(url);if(!token.isEmpty())c.setRequestProperty("Authorization","Bearer "+token);
        try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[4096];int n;while((n=in.read(b))!=-1){if(out.size()+n>256*1024)throw new IOException("数据过大");out.write(b,0,n);}
            return new JSONObject(out.toString("UTF-8"));
        }finally{c.disconnect();}
    }
}