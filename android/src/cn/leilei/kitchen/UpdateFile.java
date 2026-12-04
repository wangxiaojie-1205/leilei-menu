package cn.leilei.kitchen;
import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;
public final class UpdateFile extends ContentProvider {
    static final Uri URI=Uri.parse("content://cn.leilei.kitchen.update/update.apk");
    private File file(Uri u){if(!URI.equals(u))throw new IllegalArgumentException();return new File(getContext().getCacheDir(),"update.apk");}
    public boolean onCreate(){return true;}
    public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException{
        if(!"r".equals(mode))throw new FileNotFoundException();return ParcelFileDescriptor.open(file(u),ParcelFileDescriptor.MODE_READ_ONLY);}
    public Cursor query(Uri u,String[] projection,String s,String[] a,String sort){
        File f=file(u);String[] cols=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;
        MatrixCursor cursor=new MatrixCursor(cols);MatrixCursor.RowBuilder row=cursor.newRow();
        for(String col:cols)row.add(OpenableColumns.SIZE.equals(col)?f.length():OpenableColumns.DISPLAY_NAME.equals(col)?"leilei-menu.apk":null);return cursor;}
    public String getType(Uri u){file(u);return "application/vnd.android.package-archive";}
    public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
    public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
}