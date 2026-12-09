import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;

import com.mobile.tools.Crypto;

/**
 * Локальный интероп-тест криптографии (без Android SDK):
 *   java InteropTest key <pin> <saltHex>          -> hex ключа
 *   java InteropTest enc <pin> <in> <out>          -> base64-строки -> блобы
 *   java InteropTest dec <pin> <in> <out>          -> блобы -> base64-строки
 */
public class InteropTest {

    public static void main(String[] args) throws Exception {
        String mode = args[0];
        if ("key".equals(mode)) {
            String pin = args[1];
            byte[] salt = fromHex(args[2]);
            System.out.println(toHex(Crypto.deriveKey(pin.toCharArray(), salt).getEncoded()));
        } else if ("enc".equals(mode)) {
            String pin = args[1];
            byte[] salt = Crypto.randomBytes(Crypto.SALT_LEN);
            List<String> lines = Files.readAllLines(Paths.get(args[2]), StandardCharsets.UTF_8);
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < lines.size(); i++) {
                String line = lines.get(i);
                String plain = new String(java.util.Base64.getDecoder().decode(line), StandardCharsets.UTF_8);
                String blob = Crypto.encrypt(Crypto.deriveKey(pin.toCharArray(), salt), salt, plain);
                out.append(blob).append('\n');
            }
            Files.write(Paths.get(args[3]), out.toString().getBytes(StandardCharsets.UTF_8));
        } else if ("dec".equals(mode)) {
            String pin = args[1];
            List<String> lines = Files.readAllLines(Paths.get(args[2]), StandardCharsets.UTF_8);
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < lines.size(); i++) {
                String line = lines.get(i);
                if (!line.startsWith(Crypto.MAGIC)) {
                    System.err.println("bad magic: " + line);
                    System.exit(2);
                }
                String b64salt = line.substring(Crypto.MAGIC.length()).split(":", 2)[0];
                byte[] salt = java.util.Base64.getDecoder().decode(b64salt);
                String plain = Crypto.decrypt(Crypto.deriveKey(pin.toCharArray(), salt), line);
                if (plain == null) {
                    System.err.println("decrypt failed");
                    System.exit(3);
                }
                out.append(java.util.Base64.getEncoder().encodeToString(plain.getBytes(StandardCharsets.UTF_8)))
                        .append('\n');
            }
            Files.write(Paths.get(args[3]), out.toString().getBytes(StandardCharsets.UTF_8));
        } else {
            System.err.println("unknown mode");
            System.exit(1);
        }
    }

    static String toHex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (int i = 0; i < b.length; i++) {
            sb.append(String.format("%02x", b[i]));
        }
        return sb.toString();
    }

    static byte[] fromHex(String s) {
        byte[] r = new byte[s.length() / 2];
        for (int i = 0; i < r.length; i++) {
            r[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        }
        return r;
    }
}
