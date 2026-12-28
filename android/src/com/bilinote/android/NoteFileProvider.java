package com.bilinote.android;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.UriMatcher;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * 「在其它应用中打开」用的文件出口：把缓存 notes 目录里的笔记文件
 * 以 content:// 的形式只读借给别的应用打开一次。
 * 只读、不开放写入、路径穿越全部拦掉。
 */
public class NoteFileProvider extends ContentProvider {

    public static final String AUTHORITY = "com.bilinote.android.note.fileprovider";

    private static final int FILE = 1;
    private static final UriMatcher MATCHER = new UriMatcher(UriMatcher.NO_MATCH);

    static {
        MATCHER.addURI(AUTHORITY, "notes/*", FILE);
    }

    /** 把 content uri 解析成 notes 目录里的真实文件，任何不合规的 uri 返回 null */
    private File resolve(Uri uri) {
        if (MATCHER.match(uri) != FILE) return null;
        String name = uri.getLastPathSegment();
        if (name == null || name.isEmpty() || name.contains("/") || name.contains("\\")) return null;
        File dir = new File(getContext().getCacheDir(), "notes");
        File f = new File(dir, name);
        try {
            // 必须落在 notes 目录里面，防 ../ 之类的路径穿越
            if (!f.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) return null;
        } catch (Exception e) {
            return null;
        }
        return f.isFile() ? f : null;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = resolve(uri);
        if (f == null) throw new FileNotFoundException("笔记文件不存在");
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        File f = resolve(uri);
        if (f == null) return "text/plain";
        String lower = f.getName().toLowerCase();
        if (lower.endsWith(".md")) return "text/markdown";
        if (lower.endsWith(".zip")) return "application/zip";
        if (lower.endsWith(".xmind")) return "application/octet-stream";
        return "text/plain";
    }

    /** 接收方应用会先查文件名和大小，这里要给出来 */
    @Override
    public Cursor query(Uri uri, String[] projection, String selection,
                        String[] selectionArgs, String sortOrder) {
        File f = resolve(uri);
        MatrixCursor c = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
        if (f != null) c.addRow(new Object[]{f.getName(), f.length()});
        return c;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("只读出口，不支持写入");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("只读出口，不支持删除");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("只读出口，不支持修改");
    }
}
