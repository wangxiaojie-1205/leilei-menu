package cn.leilei.kitchen;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class ReminderJob extends JobService {
    private static final AtomicBoolean active=new AtomicBoolean(false);
    static void poll(Context context,Runnable done){
        SharedPreferences prefs=context.getSharedPreferences("kitchen",0);
        String server=prefs.getString("endpoint",""),token=prefs.getString("token","");
        if(!prefs.getBoolean("accountAuth",false) || server.isEmpty() || token.isEmpty() || (Build.VERSION.SDK_INT>=33 && context.checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=PackageManager.PERMISSION_GRANTED) || !active.compareAndSet(false,true)){
            if(done!=null)done.run();return;
        }
        new Thread(()->{try{
            String cursor=prefs.getString("cursor","");
            JSONArray events=Network.json(server+"/api/events?after="+cursor,token).getJSONArray("events");
            NotificationManager nm=context.getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel("orders","订单和开饭提醒",NotificationManager.IMPORTANCE_DEFAULT));
            android.util.Log.i("KitchenReminder","fetched="+events.length()+" enabled="+nm.areNotificationsEnabled()+" importance="+nm.getNotificationChannel("orders").getImportance());
            if(!nm.areNotificationsEnabled() || nm.getNotificationChannel("orders").getImportance()==NotificationManager.IMPORTANCE_NONE)return;
            for(int i=0;i<events.length();i++){
                JSONObject event=events.getJSONObject(i);
                synchronized(ReminderJob.class){
                if(!server.equals(prefs.getString("endpoint","")) || !token.equals(prefs.getString("token","")))break;
                String id=event.getString("id");
                PendingIntent open=PendingIntent.getActivity(context,0,new Intent(context,MainActivity.class),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
                nm.notify(id,1,new Notification.Builder(context,"orders").setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle("蕾蕾菜单").setContentText(event.getString("message")).setAutoCancel(true).setContentIntent(open).build());
                android.util.Log.i("KitchenReminder","notify event="+id+" createdMs="+event.optLong("time")+" postedMs="+System.currentTimeMillis());
                prefs.edit().putString("cursor",id).apply();
                }
            }
        }catch(Exception e){android.util.Log.w("Kitchen","提醒暂不可用",e);}finally{active.set(false);if(done!=null)done.run();}}).start();
    }
    public boolean onStartJob(JobParameters p){android.util.Log.i("KitchenReminder","job startedMs="+System.currentTimeMillis());poll(this,()->jobFinished(p,false));return true;}
    public boolean onStopJob(JobParameters p){return true;}
}