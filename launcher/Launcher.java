import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.util.*;
import java.util.zip.GZIPInputStream;

// server.jar for a Java-only game host: fetches Node.js once, then runs the Whats Left of Earth
// server (server.mjs) on the port the panel assigns, and passes the panel's "stop" through.
public class Launcher {
  static final String NODE_VERSION = "22.11.0";

  public static void main(String[] args) throws Exception {
    Path dir = Paths.get("").toAbsolutePath();
    Path node = dir.resolve("node").resolve("node");
    if (!Files.isExecutable(node)) fetchNode(node);

    Map<String, String> env = new HashMap<>(System.getenv());
    String port = env.getOrDefault("SERVER_PORT", "8420");
    env.putIfAbsent("PUBLIC_ADDR", env.getOrDefault("PUBLIC_HOST", "snowgoose.bloom.host") + ":" + port);
    System.out.println("[launcher] starting the game server on port " + port + " (public address " + env.get("PUBLIC_ADDR") + ")");

    ProcessBuilder pb = new ProcessBuilder(node.toString(), "server.mjs");
    pb.environment().putAll(env);
    pb.directory(dir.toFile());
    pb.redirectErrorStream(true);
    Process p = pb.start();

    // the game server's output, plus the line Minecraft-style panels wait for to say "Running"
    Thread out = new Thread(() -> {
      try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
        String line;
        boolean ready = false;
        while ((line = r.readLine()) != null) {
          System.out.println(line);
          if (!ready && line.contains("server on port")) {
            ready = true;
            System.out.println("Done (1.0s)! For help, type \"stop\" to shut down the game server");
          }
        }
      } catch (IOException ignored) {}
    });
    out.start();

    // the panel's Stop button writes "stop" to the console
    Thread in = new Thread(() -> {
      try (BufferedReader r = new BufferedReader(new InputStreamReader(System.in))) {
        String line;
        while ((line = r.readLine()) != null) {
          if (line.trim().equalsIgnoreCase("stop") || line.trim().equalsIgnoreCase("end")) { p.destroy(); break; }
        }
      } catch (IOException ignored) {}
    });
    in.setDaemon(true);
    in.start();
    Runtime.getRuntime().addShutdownHook(new Thread(p::destroy));

    int code = p.waitFor();
    out.join(2000);
    System.out.println("[launcher] game server stopped (" + code + ")");
    System.exit(code);
  }

  // Download the official Node.js build and keep only bin/node from it.
  static void fetchNode(Path node) throws Exception {
    String a = System.getProperty("os.arch");
    String arch = a.equals("aarch64") || a.equals("arm64") ? "arm64" : "x64";
    String name = "node-v" + NODE_VERSION + "-linux-" + arch;
    String url = "https://nodejs.org/dist/v" + NODE_VERSION + "/" + name + ".tar.gz";
    System.out.println("[launcher] first start: downloading Node.js " + NODE_VERSION + " (" + arch + ")…");
    HttpClient http = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).build();
    HttpResponse<InputStream> res = http.send(HttpRequest.newBuilder(URI.create(url)).build(), HttpResponse.BodyHandlers.ofInputStream());
    if (res.statusCode() != 200) throw new IOException("download failed: HTTP " + res.statusCode() + " for " + url);
    Files.createDirectories(node.getParent());
    try (InputStream tar = new BufferedInputStream(new GZIPInputStream(res.body(), 1 << 16))) {
      byte[] header = new byte[512];
      while (readFully(tar, header)) {
        String entry = new String(header, 0, 100).replace("\0", "");
        if (entry.isEmpty()) break;
        String prefix = new String(header, 345, 155).replace("\0", "");
        if (!prefix.isEmpty()) entry = prefix + "/" + entry;
        long size = Long.parseLong(new String(header, 124, 12).replace("\0", "").trim(), 8);
        long padded = (size + 511) / 512 * 512;
        if (entry.endsWith("/bin/node") && header[156] == '0' || entry.endsWith("/bin/node") && header[156] == 0) {
          Path tmp = node.resolveSibling("node.part");
          try (OutputStream o = Files.newOutputStream(tmp)) {
            byte[] buf = new byte[1 << 16];
            long left = size;
            while (left > 0) {
              int n = tar.read(buf, 0, (int) Math.min(buf.length, left));
              if (n < 0) throw new EOFException();
              o.write(buf, 0, n);
              left -= n;
            }
          }
          tar.skipNBytes(padded - size);
          tmp.toFile().setExecutable(true);
          Files.move(tmp, node, StandardCopyOption.REPLACE_EXISTING);
          System.out.println("[launcher] Node.js ready");
          return;
        }
        tar.skipNBytes(padded);
      }
    }
    throw new IOException("bin/node was not in " + url);
  }

  static boolean readFully(InputStream in, byte[] b) throws IOException {
    int off = 0;
    while (off < b.length) {
      int n = in.read(b, off, b.length - off);
      if (n < 0) return false;
      off += n;
    }
    return true;
  }
}
