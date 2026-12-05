package com.pspwlk.mt;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;

/**
 * Native SQLite DB viewer & SQL query runner with seamless root staging
 * for protected databases under /data/data/.../databases/.
 */
public final class SqliteBridge {

    private SqliteBridge() {}

    public static JSONObject listTables(Context ctx, String dbPath) throws Exception {
        StagedDb staged = stage(ctx, dbPath, true);
        SQLiteDatabase db = null;
        try {
            db = SQLiteDatabase.openDatabase(staged.file.getAbsolutePath(), null, SQLiteDatabase.OPEN_READONLY);
            JSONArray tables = new JSONArray();
            try (Cursor c = db.rawQuery(
                    "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view') ORDER BY type, name",
                    null)) {
                while (c.moveToNext()) {
                    String name = c.getString(0);
                    String type = c.getString(1);
                    String sql = c.isNull(2) ? "" : c.getString(2);
                    long rowCount = -1;
                    try (Cursor cc = db.rawQuery("SELECT COUNT(*) FROM " + quoteIdent(name), null)) {
                        if (cc.moveToFirst()) rowCount = cc.getLong(0);
                    } catch (Throwable ignored) {}
                    JSONObject obj = new JSONObject();
                    obj.put("name", name);
                    obj.put("type", type);
                    obj.put("rows", rowCount);
                    obj.put("sql", sql);
                    tables.put(obj);
                }
            }
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("path", dbPath);
            res.put("viaRoot", staged.isTemp);
            res.put("size", staged.file.length());
            res.put("tables", tables);
            return res;
        } finally {
            if (db != null) try { db.close(); } catch (Throwable ignored) {}
            staged.cleanup();
        }
    }

    public static JSONObject runQuery(Context ctx, String dbPath, String sql, int limit) throws Exception {
        if (sql == null || sql.trim().isEmpty()) {
            throw new Exception("Пустой SQL-запрос");
        }
        String trimmed = sql.trim();
        String upper = trimmed.toUpperCase();
        boolean isReadOnly = upper.startsWith("SELECT") || upper.startsWith("PRAGMA")
                || upper.startsWith("EXPLAIN") || upper.startsWith("WITH");
        int maxRows = Math.max(1, Math.min(limit > 0 ? limit : 200, 1000));

        StagedDb staged = stage(ctx, dbPath, isReadOnly);
        SQLiteDatabase db = null;
        try {
            int flags = isReadOnly ? SQLiteDatabase.OPEN_READONLY : SQLiteDatabase.OPEN_READWRITE;
            db = SQLiteDatabase.openDatabase(staged.file.getAbsolutePath(), null, flags);
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("readOnly", isReadOnly);
            res.put("viaRoot", staged.isTemp);

            if (isReadOnly) {
                try (Cursor c = db.rawQuery(trimmed, null)) {
                    String[] cols = c.getColumnNames();
                    JSONArray colArr = new JSONArray();
                    for (String col : cols) colArr.put(col);
                    JSONArray rows = new JSONArray();
                    int count = 0;
                    boolean truncated = false;
                    while (c.moveToNext()) {
                        if (count >= maxRows) {
                            truncated = true;
                            break;
                        }
                        JSONArray row = new JSONArray();
                        for (int i = 0; i < cols.length; i++) {
                            int t = c.getType(i);
                            if (t == Cursor.FIELD_TYPE_NULL) {
                                row.put(JSONObject.NULL);
                            } else if (t == Cursor.FIELD_TYPE_INTEGER) {
                                row.put(c.getLong(i));
                            } else if (t == Cursor.FIELD_TYPE_FLOAT) {
                                row.put(c.getDouble(i));
                            } else if (t == Cursor.FIELD_TYPE_BLOB) {
                                byte[] b = c.getBlob(i);
                                int cap = Math.min(b.length, 64);
                                row.put("[BLOB " + b.length + "B: " + Base64.encodeToString(b, 0, cap, Base64.NO_WRAP) + "]");
                            } else {
                                row.put(c.getString(i));
                            }
                        }
                        rows.put(row);
                        count++;
                    }
                    res.put("columns", colArr);
                    res.put("rows", rows);
                    res.put("truncated", truncated);
                }
            } else {
                db.execSQL(trimmed);
                long changes = 0;
                try (Cursor cc = db.rawQuery("SELECT changes()", null)) {
                    if (cc.moveToFirst()) changes = cc.getLong(0);
                } catch (Throwable ignored) {}
                db.close();
                db = null;
                if (staged.isTemp) {
                    staged.commitBack();
                }
                res.put("changes", changes);
                res.put("columns", new JSONArray());
                res.put("rows", new JSONArray());
            }
            return res;
        } finally {
            if (db != null) try { db.close(); } catch (Throwable ignored) {}
            staged.cleanup();
        }
    }

    private static String quoteIdent(String name) {
        return "\"" + name.replace("\"", "\"\"") + "\"";
    }

    private static StagedDb stage(Context ctx, String path, boolean readOnly) throws Exception {
        File direct = new File(path);
        if (direct.exists() && direct.canRead() && (readOnly || direct.canWrite())) {
            return new StagedDb(direct, path, false);
        }
        if (!RootShell.checkRoot(false)) {
            throw new Exception("Нет доступа к БД (нужен Root для " + path + ")");
        }
        File dir = new File(ctx.getCacheDir(), "sql_stage");
        if (!dir.exists()) dir.mkdirs();
        File tmp = new File(dir, "db_" + System.nanoTime() + ".sqlite");
        String qSrc = RootShell.shQuote(path);
        String qTmp = RootShell.shQuote(tmp.getAbsolutePath());
        String cmd = "cp " + qSrc + " " + qTmp
                + " && ([ ! -f " + RootShell.shQuote(path + "-wal") + " ] || cp " + RootShell.shQuote(path + "-wal") + " " + RootShell.shQuote(tmp.getAbsolutePath() + "-wal") + ")"
                + " && ([ ! -f " + RootShell.shQuote(path + "-shm") + " ] || cp " + RootShell.shQuote(path + "-shm") + " " + RootShell.shQuote(tmp.getAbsolutePath() + "-shm") + ")"
                + " && chmod 0666 " + qTmp + "* 2>/dev/null || chmod 0666 " + qTmp;
        RootShell.Result r = RootShell.exec(cmd, true, 15000);
        if (!r.ok() || !tmp.exists()) {
            throw new Exception("Не удалось скопировать БД через root: " + r.stderr.trim());
        }
        return new StagedDb(tmp, path, true);
    }

    private static final class StagedDb {
        final File file;
        final String origPath;
        final boolean isTemp;

        StagedDb(File file, String origPath, boolean isTemp) {
            this.file = file;
            this.origPath = origPath;
            this.isTemp = isTemp;
        }

        void commitBack() throws Exception {
            if (!isTemp) return;
            String qSrc = RootShell.shQuote(file.getAbsolutePath());
            String qDst = RootShell.shQuote(origPath);
            String qBak = RootShell.shQuote(origPath + ".bak");
            String cmd = "cp -p " + qDst + " " + qBak + " 2>/dev/null || true; "
                    + "cat " + qSrc + " > " + qDst;
            RootShell.Result r = RootShell.exec(cmd, true, 15000);
            if (!r.ok()) {
                throw new Exception("Ошибка записи БД обратно: " + r.stderr.trim());
            }
        }

        void cleanup() {
            if (!isTemp) return;
            try { file.delete(); } catch (Throwable ignored) {}
            try { new File(file.getAbsolutePath() + "-wal").delete(); } catch (Throwable ignored) {}
            try { new File(file.getAbsolutePath() + "-shm").delete(); } catch (Throwable ignored) {}
            try { new File(file.getAbsolutePath() + "-journal").delete(); } catch (Throwable ignored) {}
        }
    }
}
