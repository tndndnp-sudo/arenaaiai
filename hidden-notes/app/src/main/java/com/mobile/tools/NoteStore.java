package com.mobile.tools;

import android.os.Environment;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

import javax.crypto.SecretKey;

/**
 * Папка и файлы заметок: /storage/emulated/0/Uploaded/note_*.exe
 * Файл — текст, начинающийся с подписи MZHN1:, внутри зашифрованный заголовок и текст.
 */
public final class NoteStore {

    public static final String EXT = ".exe";

    private NoteStore() {
    }

    public static File dir() {
        return new File(Environment.getExternalStorageDirectory(), "Uploaded");
    }

    /** Наш файл (с волшебной подписью), новые сверху. */
    public static List<File> rawNotes() {
        List<File> out = new ArrayList<File>();
        File[] files = dir().listFiles();
        if (files == null) {
            return out;
        }
        for (int i = 0; i < files.length; i++) {
            File f = files[i];
            if (!f.isFile()) {
                continue;
            }
            String n = f.getName();
            if (n.endsWith(EXT) && hasMagic(f)) {
                out.add(f);
            }
        }
        Collections.sort(out, new Comparator<File>() {
            public int compare(File a, File b) {
                if (b.lastModified() != a.lastModified()) {
                    return b.lastModified() > a.lastModified() ? 1 : -1;
                }
                return a.getName().compareTo(b.getName());
            }
        });
        return out;
    }

    private static boolean hasMagic(File f) {
        byte[] head = new byte[Crypto.MAGIC.length()];
        FileInputStream in = null;
        try {
            in = new FileInputStream(f);
            int r = in.read(head);
            return r == head.length && Crypto.MAGIC.equals(new String(head, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return false;
        } finally {
            close(in);
        }
    }

    public static String readFile(File f) throws Exception {
        long len = f.length();
        if (len > 4L * 1024 * 1024) {
            throw new java.io.IOException("файл слишком большой");
        }
        byte[] buf = new byte[(int) len];
        FileInputStream in = null;
        try {
            in = new FileInputStream(f);
            int off = 0;
            while (off < buf.length) {
                int r = in.read(buf, off, buf.length - off);
                if (r < 0) {
                    break;
                }
                off += r;
            }
            if (off != buf.length) {
                throw new java.io.IOException("неполное чтение");
            }
        } finally {
            close(in);
        }
        return new String(buf, StandardCharsets.UTF_8);
    }

    /** Атомарная запись: временный файл + переименование. */
    public static void writeFile(File f, String content) throws Exception {
        File dir = f.getParentFile();
        File tmp = new File(dir, f.getName() + ".tmp");
        FileOutputStream out = null;
        try {
            out = new FileOutputStream(tmp);
            out.write(content.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } finally {
            close(out);
        }
        if (!tmp.renameTo(f)) {
            out = null;
            try {
                out = new FileOutputStream(f);
                out.write(content.getBytes(StandardCharsets.UTF_8));
            } finally {
                close(out);
                tmp.delete();
            }
        }
    }

    /** Новый уникальный файл для заметки (запись — при сохранении). */
    public static File newFile() {
        File d = dir();
        if (!d.exists()) {
            d.mkdirs();
        }
        long ts = System.currentTimeMillis();
        File f = new File(d, "note_" + ts + EXT);
        int i = 1;
        while (f.exists()) {
            f = new File(d, "note_" + ts + "_" + i + EXT);
            i++;
        }
        return f;
    }

    public static void delete(File f) {
        f.delete();
    }

    /** Расшифровать все заметки (нужен Session.key). */
    public static List<Note> loadAll() {
        List<Note> out = new ArrayList<Note>();
        SecretKey k = Session.key;
        if (k == null) {
            return out;
        }
        List<File> files = rawNotes();
        for (int i = 0; i < files.size(); i++) {
            File f = files.get(i);
            try {
                String plain = Session.decryptText(readFile(f));
                if (plain == null) {
                    continue;
                }
                Note n = new Note();
                n.file = f;
                int nl = plain.indexOf('\n');
                if (nl >= 0) {
                    n.title = plain.substring(0, nl);
                    n.body = plain.substring(nl + 1);
                } else {
                    n.title = plain;
                    n.body = "";
                }
                if (n.title.trim().length() == 0) {
                    n.title = "Без названия";
                }
                n.modified = f.lastModified();
                out.add(n);
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    public static String pack(String title, String body) {
        return title + "\n" + body;
    }

    public static void deleteAll() {
        List<File> files = rawNotes();
        for (int i = 0; i < files.size(); i++) {
            files.get(i).delete();
        }
    }

    private static void close(java.io.Closeable c) {
        if (c != null) {
            try {
                c.close();
            } catch (Exception ignored) {
            }
        }
    }

    public static class Note {
        public File file;
        public String title;
        public String body;
        public long modified;
    }
}
